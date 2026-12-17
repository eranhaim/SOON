/**
 * Google Calendar for vendors: a separate "SOON" calendar in the vendor's own Google account
 * (under "My calendars", not "Other calendars" like an ICS subscription). Every calendar entry
 * is pushed to it, and edits / deletions follow. Scope `calendar.app.created`: the app can only
 * see and change calendars it created.
 *
 * Needs GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (the same Google Cloud app as sign-in) and the
 * redirect URI <PUBLIC_URL>/api/google-calendar/callback registered in Google Cloud.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { and, eq } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { z } from 'zod';

import { db } from '../db';
import { account, availabilityEntry, lead, vendor, vendorGoogleCalendar, wedding } from '../db/schema';
import { env, isDev } from '../env';
import { parseBody, requireOwnVendor } from '../session';

const PUBLIC_URL = env.BETTER_AUTH_URL.replace(/\/$/, '');
const REDIRECT_URI = `${PUBLIC_URL}/api/google-calendar/callback`;
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created openid email';
const API = 'https://www.googleapis.com/calendar/v3';

export const googleCalendarEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

const sign = (v: string) => createHmac('sha256', env.BETTER_AUTH_SECRET).update(`gcal:${v}`).digest('base64url').slice(0, 32);

/** OAuth `state`: who connects, when, whether consent was forced, and where the app wants to land. */
type ConnectState = { v: string; t: number; c?: 1; r?: string };
function makeState(s: ConnectState) {
  const raw = Buffer.from(JSON.stringify(s)).toString('base64url');
  return `${raw}.${sign(raw)}`;
}
function verifyState(state: string | undefined): ConnectState | null {
  const [raw, sig] = (state ?? '').split('.');
  if (!raw || !sig) return null;
  const expected = Buffer.from(sign(raw));
  if (expected.length !== Buffer.from(sig).length || !timingSafeEqual(expected, Buffer.from(sig))) return null;
  try {
    const s = JSON.parse(Buffer.from(raw, 'base64url').toString()) as ConnectState;
    if (typeof s.v !== 'string' || typeof s.t !== 'number' || Date.now() - s.t > 15 * 60_000) return null;
    return s;
  } catch {
    return null;
  }
}

/** Only the app's own deep links may be a return address (no open redirect). */
const APP_RETURN = isDev ? /^(soon|exp):\/\/[^\s?#]*$/ : /^soon:\/\/[^\s?#]*$/;

function emailOfIdToken(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  try {
    return (JSON.parse(Buffer.from(idToken.split('.')[1]!, 'base64url').toString()) as { email?: string }).email ?? null;
  } catch {
    return null;
  }
}

function consentUrl(state: ConnectState, loginHint: string | null | undefined) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    include_granted_scopes: 'true',
    // Google gives a refresh token only on its consent screen. Force it only when none is stored,
    // so a reconnect, or a vendor who signed in with Google, is one tap on their own account.
    ...(state.c ? { prompt: 'consent' } : {}),
    ...(loginHint ? { login_hint: loginHint } : {}),
    state: makeState(state),
  })}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }),
  });
  const data = (await res.json()) as { access_token?: string; refresh_token?: string; id_token?: string; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google token error: ${data.error ?? res.status}`);
  return data;
}

async function accessTokenFor(vendorId: string) {
  const [row] = await db.select().from(vendorGoogleCalendar).where(eq(vendorGoogleCalendar.vendorId, vendorId));
  if (!row?.refreshToken) return null;
  const { access_token } = await tokenRequest({ grant_type: 'refresh_token', refresh_token: row.refreshToken });
  return { token: access_token!, calendarId: row.calendarId };
}

async function gapi(token: string, method: string, path: string, body?: unknown) {
  return fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/**
 * The vendor's SOON calendar: the stored one while Google still has it (a reconnect must not
 * add a second calendar), else a new one. A Google outage throws instead of creating a duplicate.
 */
export async function soonCalendarId(token: string, storedId: string | null | undefined, businessName: string | null | undefined) {
  if (storedId) {
    const res = await gapi(token, 'GET', `/calendars/${encodeURIComponent(storedId)}`);
    if (res.ok) return storedId;
    if (res.status === 429 || res.status >= 500) throw new Error(`check calendar ${res.status}`);
  }
  const res = await gapi(token, 'POST', '/calendars', { summary: `SOON · ${businessName ?? 'יומן העסק'}`, timeZone: 'Asia/Jerusalem' });
  const cal = (await res.json()) as { id?: string };
  if (!res.ok || !cal.id) throw new Error(`create calendar ${res.status}`);
  return cal.id;
}

/** Google event ids allow [a-v0-9]; a UUID without dashes fits. */
const eventIdOf = (entryId: string) => `soon${entryId.replace(/-/g, '')}`;

const STATUS_HE: Record<string, string> = { booked: 'סגור', pending: 'ממתין', unavailable: 'לא זמין', available: 'פנוי' };

type GoogleAuth = { token: string; calendarId: string };

/** Push one entry (create or update). Best effort: errors are stored, never thrown. */
export async function syncCalendarEntry(vendorId: string, entryId: string, log: FastifyBaseLogger, known?: GoogleAuth) {
  if (!googleCalendarEnabled) return;
  try {
    const auth = known ?? (await accessTokenFor(vendorId));
    if (!auth) return;
    const [row] = await db
      .select({ e: availabilityEntry, w1: wedding.partner1Name, w2: wedding.partner2Name, client: lead.clientName })
      .from(availabilityEntry)
      .leftJoin(lead, eq(lead.id, availabilityEntry.leadId))
      .leftJoin(wedding, eq(wedding.id, availabilityEntry.weddingId))
      .where(eq(availabilityEntry.id, entryId));
    if (!row) return await deleteCalendarEntry(vendorId, entryId, log);
    const e = row.e;
    const who = row.w1 ? `${row.w1} ו${row.w2}` : row.client;
    const event = {
      id: eventIdOf(e.id),
      summary: e.title ?? who ?? 'SOON',
      location: e.location ?? undefined,
      description: [who ? `לקוח: ${who}` : null, `סטטוס: ${STATUS_HE[e.status] ?? e.status}`, e.note].filter(Boolean).join('\n'),
      start: { dateTime: e.startsAt.toISOString() },
      end: { dateTime: e.endsAt.toISOString() },
      transparency: e.status === 'available' ? 'transparent' : 'opaque',
    };
    const cal = encodeURIComponent(auth.calendarId);
    let res = await gapi(auth.token, 'PUT', `/calendars/${cal}/events/${event.id}`, event);
    if (res.status === 404) res = await gapi(auth.token, 'POST', `/calendars/${cal}/events`, event);
    if (!res.ok) throw new Error(`Google event ${res.status}`);
    if (!known) await db.update(vendorGoogleCalendar).set({ lastError: null }).where(eq(vendorGoogleCalendar.vendorId, vendorId));
  } catch (err) {
    log.warn({ err, vendorId, entryId }, 'google calendar sync failed');
    await db
      .update(vendorGoogleCalendar)
      .set({ lastError: err instanceof Error ? err.message.slice(0, 200) : 'sync failed' })
      .where(eq(vendorGoogleCalendar.vendorId, vendorId));
  }
}

export async function deleteCalendarEntry(vendorId: string, entryId: string, log: FastifyBaseLogger) {
  if (!googleCalendarEnabled) return;
  try {
    const auth = await accessTokenFor(vendorId);
    if (!auth) return;
    await gapi(auth.token, 'DELETE', `/calendars/${encodeURIComponent(auth.calendarId)}/events/${eventIdOf(entryId)}`);
  } catch (err) {
    log.warn({ err, vendorId, entryId }, 'google calendar delete failed');
  }
}

/** First sync after connecting: one access token for all entries. */
async function syncAll(vendorId: string, log: FastifyBaseLogger) {
  const auth = await accessTokenFor(vendorId);
  if (!auth) return;
  const rows = await db.select({ id: availabilityEntry.id }).from(availabilityEntry).where(eq(availabilityEntry.vendorId, vendorId));
  for (const r of rows) await syncCalendarEntry(vendorId, r.id, log, auth);
  await db.update(vendorGoogleCalendar).set({ lastError: null }).where(eq(vendorGoogleCalendar.vendorId, vendorId));
}

export async function googleCalendarRoutes(app: FastifyInstance) {
  app.get('/api/vendors/me/google-calendar', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const [row] = await db.select().from(vendorGoogleCalendar).where(eq(vendorGoogleCalendar.vendorId, ctx.vendor.id));
    // A row without a token is a disconnected vendor (the row keeps the calendar for a reconnect).
    const connected = Boolean(row?.refreshToken);
    // Before connecting: the Google account they signed in with, so the app can name it.
    const [google] = row?.googleEmail
      ? []
      : await db
          .select({ idToken: account.idToken })
          .from(account)
          .where(and(eq(account.userId, ctx.user.id), eq(account.providerId, 'google')))
          .limit(1);
    return {
      available: googleCalendarEnabled,
      connected,
      email: row?.googleEmail ?? emailOfIdToken(google?.idToken) ?? null,
      lastError: connected ? (row?.lastError ?? null) : null,
    };
  });

  /**
   * Start: the Google page URL (the app opens it). One tap when possible: the vendor's Google
   * account is hinted (the one connected before, the one they signed in with, or their email).
   * `returnTo` (native app only): a soon:// deep link to land on after Google.
   */
  app.post('/api/vendors/me/google-calendar/connect', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const body = await parseBody(z.object({ returnTo: z.string().max(200).optional() }), request.body ?? {}, reply);
    if (!body) return;
    if (!googleCalendarEnabled) return reply.status(503).send({ error: 'החיבור ל־Google עוד לא הוגדר' });
    const [stored] = await db
      .select({ email: vendorGoogleCalendar.googleEmail, refreshToken: vendorGoogleCalendar.refreshToken })
      .from(vendorGoogleCalendar)
      .where(eq(vendorGoogleCalendar.vendorId, ctx.vendor.id));
    const [google] = await db
      .select({ sub: account.accountId, idToken: account.idToken })
      .from(account)
      .where(and(eq(account.userId, ctx.user.id), eq(account.providerId, 'google')))
      .limit(1);
    const googleEmail = stored?.email ?? emailOfIdToken(google?.idToken);
    const returnTo = body.returnTo && APP_RETURN.test(body.returnTo) ? body.returnTo : undefined;
    const state: ConnectState = { v: ctx.vendor.id, t: Date.now(), ...(stored?.refreshToken ? {} : { c: 1 as const }), ...(returnTo ? { r: returnTo } : {}) };
    return { url: consentUrl(state, googleEmail ?? google?.sub ?? ctx.user.email), email: googleEmail ?? null };
  });

  /** Google sends the vendor back here: save the token, find or create the SOON calendar, push all entries. */
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/google-calendar/callback', async (request, reply) => {
    const state = verifyState(request.query.state);
    const back = (status: string) =>
      reply.redirect(state?.r ? `${state.r}?google=${status}` : `${PUBLIC_URL}/vendor/calendar?google=${status}`);
    if (!state || !request.query.code || request.query.error) return back('cancelled');
    const vendorId = state.v;
    try {
      const tokens = await tokenRequest({ grant_type: 'authorization_code', code: request.query.code, redirect_uri: REDIRECT_URI });
      const email = emailOfIdToken(tokens.id_token);
      const [stored] = await db.select().from(vendorGoogleCalendar).where(eq(vendorGoogleCalendar.vendorId, vendorId));
      let refreshToken = tokens.refresh_token;
      if (!refreshToken && stored?.refreshToken) {
        // Reconnect without the consent screen: keep the stored token if Google still honours it.
        const alive = await tokenRequest({ grant_type: 'refresh_token', refresh_token: stored.refreshToken }).then(
          () => true,
          () => false,
        );
        if (alive) refreshToken = stored.refreshToken;
      }
      if (!refreshToken) {
        // No usable token: one more pass, this time with the consent screen.
        if (state.c) throw new Error('no refresh token');
        return reply.redirect(consentUrl({ ...state, t: Date.now(), c: 1 }, email ?? stored?.googleEmail));
      }

      const [v] = await db.select({ name: vendor.businessName }).from(vendor).where(eq(vendor.id, vendorId));
      const calendarId = await soonCalendarId(tokens.access_token!, stored?.calendarId, v?.name);
      const googleEmail = email ?? stored?.googleEmail ?? null;
      await db
        .insert(vendorGoogleCalendar)
        .values({ vendorId, refreshToken, calendarId, googleEmail })
        .onConflictDoUpdate({
          target: vendorGoogleCalendar.vendorId,
          set: { refreshToken, calendarId, googleEmail, connectedAt: new Date(), lastError: null },
        });
      void syncAll(vendorId, request.log).catch((err) => request.log.error({ err, vendorId }, 'google calendar first sync failed'));
      return back('connected');
    } catch (err) {
      request.log.error({ err }, 'google calendar connect failed');
      return back('failed');
    }
  });

  /**
   * Disconnect (the SOON calendar stays in Google; the vendor can delete it there). Only the token
   * goes: the calendar id and email stay, so a reconnect reuses that calendar instead of a new one.
   */
  app.delete('/api/vendors/me/google-calendar', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const [row] = await db
      .update(vendorGoogleCalendar)
      .set({ refreshToken: null, lastError: null })
      .where(eq(vendorGoogleCalendar.vendorId, ctx.vendor.id))
      .returning({ email: vendorGoogleCalendar.googleEmail });
    return { available: googleCalendarEnabled, connected: false, email: row?.email ?? null, lastError: null };
  });
}
