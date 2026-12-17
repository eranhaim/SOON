/**
 * The vendor's business tools: leads/CRM (spec §10), client payments (§13), the business
 * calendar (§11) and the dashboard (§9). Calendar entries read client details from the lead
 * they link to — nothing is copied (spec §19).
 */
import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';

import {
  ACTIVE_LEAD_STATUSES,
  addDays,
  calendarEntryInputSchema,
  calendarEntryUpdateSchema,
  CLOSED_LEAD_STATUSES,
  coupleContactSchema,
  isIsoDate,
  isValidHandle,
  LEAD_STATUSES,
  leadCreateSchema,
  leadFromWeddingSchema,
  leadPaymentInputSchema,
  leadPaymentUpdateSchema,
  leadUpdateSchema,
  normalizeHandle,
  receiptNudgeSchema,
  todayIso,
  type CalendarEntryDTO,
  type CoupleSearchItem,
  type LeadDetailDTO,
  type LeadListItem,
  type LeadPaymentDTO,
  type LeadsDTO,
  type LeadStatus,
  type VendorDashboardDTO,
  type VendorSettings,
} from '@soon/shared';

import { db } from '../db';
import {
  availabilityEntry,
  clientDocument,
  contract,
  conversation,
  lead,
  leadPayment,
  message,
  review,
  savedVendor,
  vendor,
  vendorPackage,
  vendorStatDaily,
  wedding,
} from '../db/schema';
import { badRequest, isCheckViolation, isUuid, notFound } from '../http';
import { parseBody, requireOwnVendor } from '../session';
import { dayBounds } from '../services/availability';
import { icsDocument, icsEvent, icsUtc } from '../services/ics';
import { paidOnToInstant, syncReportedPayment } from '../services/vendor-payments';
import { BLOCKED_CHAT_ERROR, chatBlocked, openThread, postMessage, unreadTotal } from './conversations';
import { deleteCalendarEntry, syncCalendarEntry } from './google-calendar';

// ---------- leads ----------

/** The one couple–vendor thread of a lead (linked by lead, or by the same couple). */
const leadConversationJoin = or(
  eq(conversation.leadId, lead.id),
  and(eq(conversation.vendorId, lead.vendorId), eq(conversation.weddingId, lead.weddingId)),
);

const clientNameSql = sql<string>`coalesce(${lead.clientName}, ${wedding.partner1Name} || ' ו' || ${wedding.partner2Name})`;

function unreadForVendorSql(ownerUserId: string) {
  return sql<number>`coalesce((select count(*)::int from ${message} m
    where m.conversation_id = ${conversation.id} and m.sender_user_id <> ${ownerUserId}
      and (${conversation.vendorReadAt} is null or m.created_at > ${conversation.vendorReadAt})), 0)`;
}

/**
 * The couple has written in the thread (contact details and budget may then be shown).
 * Automatic notices (kind 'system', e.g. "the date changed") don't count.
 */
function coupleWroteSql(ownerUserId: string) {
  return sql<boolean>`exists (select 1 from ${message} m
    where m.conversation_id = ${conversation.id} and m.sender_user_id <> ${ownerUserId} and m.kind is null)`;
}

/** The newest message came from the couple: they are waiting for the vendor (automatic notices aside). */
function awaitingReplySql(ownerUserId: string) {
  return sql<boolean>`coalesce((select m.sender_user_id <> ${ownerUserId} from ${message} m
    where m.conversation_id = ${conversation.id} and m.kind is null order by m.created_at desc limit 1), false)`;
}

/** Phone the vendor entered, else a partner's phone once the couple has written (privacy). */
function contactPhoneSql(ownerUserId: string) {
  return sql<string | null>`coalesce(${lead.clientPhone}, case when ${coupleWroteSql(ownerUserId)} then (
    select u.phone from wedding_member wm join "user" u on u.id = wm.user_id
    where wm.wedding_id = ${lead.weddingId} and u.phone is not null order by wm.created_at limit 1) end)`;
}

const leadPaidSql = sql<number>`coalesce((select sum(p.amount_agorot)::int from ${leadPayment} p
  where p.lead_id = ${lead.id} and p.paid_at is not null), 0)`;

const nextPaymentSql = sql<{ title: string; amountAgorot: number; dueDate: string } | null>`(
  select json_build_object('title', p.title, 'amountAgorot', p.amount_agorot, 'dueDate', p.due_date::text)
  from ${leadPayment} p where p.lead_id = ${lead.id} and p.paid_at is null and p.due_date is not null
  order by p.due_date asc limit 1)`;

/** A receipt (not cancelled) was issued for this lead. */
const leadHasReceiptSql = sql<boolean>`exists (select 1 from ${clientDocument} d
  where d.lead_id = "lead"."id" and d.kind = 'receipt' and d.cancelled_at is null)`;

/** The vendor wants receipt reminders (settings.receiptNudges, default on). */
const receiptNudgesOnSql = sql<boolean>`coalesce((select (v.settings->>'receiptNudges')::boolean from ${vendor} v where v.id = "lead"."vendor_id"), true)`;

/** Booked / completed client with an event date and no receipt yet (reminders on). */
const needsReceiptSql = sql<boolean>`(${lead.status} in ('booked', 'completed') and ${lead.eventDate} is not null
  and not ${leadHasReceiptSql} and ${receiptNudgesOnSql})`;

async function listLeads(vendorId: string, ownerUserId: string, where?: SQL): Promise<LeadListItem[]> {
  const rows = await db
    .select({
      l: lead,
      clientName: clientNameSql,
      conversationId: conversation.id,
      unread: unreadForVendorSql(ownerUserId),
      awaitingReply: awaitingReplySql(ownerUserId),
      lastMessageAt: conversation.lastMessageAt,
      region: wedding.region,
      phone: contactPhoneSql(ownerUserId),
      paid: leadPaidSql,
      nextPayment: nextPaymentSql,
      needsReceipt: needsReceiptSql,
    })
    .from(lead)
    .leftJoin(wedding, eq(wedding.id, lead.weddingId))
    .leftJoin(conversation, leadConversationJoin)
    .where(and(eq(lead.vendorId, vendorId), where))
    .orderBy(desc(lead.updatedAt))
    .limit(500);
  return rows.map(({ l, clientName, conversationId, unread, awaitingReply, lastMessageAt, region, phone, paid, nextPayment, needsReceipt }) => ({
    id: l.id,
    clientName,
    source: l.source,
    status: l.status,
    eventDate: l.eventDate,
    location: l.location,
    guestCount: l.guestCount,
    quotedPriceAgorot: l.quotedPriceAgorot,
    nextAction: l.nextAction,
    nextActionAt: l.nextActionAt?.toISOString() ?? null,
    conversationId,
    unread,
    awaitingReply,
    lastMessageAt: lastMessageAt?.toISOString() ?? null,
    region,
    phone,
    paidAgorot: paid,
    nextPayment,
    needsReceipt,
    updatedAt: l.updatedAt.toISOString(),
  }));
}

// ---------- calendar ----------

const paidSql = sql<number>`coalesce((select sum(${leadPayment.amountAgorot})::int from ${leadPayment}
  where ${leadPayment.leadId} = ${availabilityEntry.leadId} and ${leadPayment.paidAt} is not null), 0)`;

export async function listEntries(vendorId: string, where?: SQL, limit = 1000): Promise<CalendarEntryDTO[]> {
  const rows = await db
    .select({
      e: availabilityEntry,
      clientName: sql<string | null>`case when ${lead.id} is null then null else ${clientNameSql} end`,
      clientPhone: lead.clientPhone,
      leadStatus: lead.status,
      quoted: lead.quotedPriceAgorot,
      paid: paidSql,
      coupleNames: sql<string | null>`case when ${wedding.id} is null then null else ${wedding.partner1Name} || ' ו' || ${wedding.partner2Name} end`,
    })
    .from(availabilityEntry)
    .leftJoin(lead, eq(lead.id, availabilityEntry.leadId))
    .leftJoin(wedding, eq(wedding.id, sql`coalesce(${availabilityEntry.weddingId}, ${lead.weddingId})`))
    .where(and(eq(availabilityEntry.vendorId, vendorId), where))
    .orderBy(asc(availabilityEntry.startsAt))
    .limit(limit);
  return rows.map(({ e, clientName, clientPhone, leadStatus, quoted, paid, coupleNames }) => ({
    id: e.id,
    status: e.status,
    kind: e.kind,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt.toISOString(),
    title: e.title,
    location: e.location,
    note: e.note,
    leadId: e.leadId,
    clientName,
    clientPhone,
    leadStatus,
    quotedPriceAgorot: quoted,
    paidAgorot: paid,
    weddingId: e.weddingId,
    coupleNames,
    depositAgorot: e.depositAgorot,
  }));
}

/**
 * Lead for a registered couple: reuse the vendor's existing lead or create one (source: app).
 * Used when the vendor picks a couple from the search (calendar entry or "new client").
 */
async function leadForWedding(vendorId: string, weddingId: string): Promise<string | null> {
  const [w] = await db
    .select({ id: wedding.id, date: wedding.weddingDate, venue: wedding.venueName })
    .from(wedding)
    .where(eq(wedding.id, weddingId));
  if (!w) return null;
  const [row] = await db
    .insert(lead)
    .values({ vendorId, weddingId: w.id, source: 'manual', status: 'new', eventDate: w.date, location: w.venue })
    .onConflictDoUpdate({ target: [lead.vendorId, lead.weddingId], set: { updatedAt: new Date() } })
    .returning({ id: lead.id });
  // An existing chat with this couple now belongs to the client card too.
  await db
    .update(conversation)
    .set({ leadId: row!.id })
    .where(and(eq(conversation.vendorId, vendorId), eq(conversation.weddingId, w.id), isNull(conversation.leadId)));
  return row!.id;
}

async function weddingOfLead(leadId: string): Promise<string | null> {
  const [l] = await db.select({ w: lead.weddingId }).from(lead).where(eq(lead.id, leadId));
  return l?.w ?? null;
}

async function loadLead(vendorId: string, ownerUserId: string, id: string): Promise<LeadDetailDTO | null> {
  const [item] = await listLeads(vendorId, ownerUserId, eq(lead.id, id));
  if (!item) return null;
  const [[row], payments, calendar] = await Promise.all([
    db
      .select({
        l: lead,
        packageName: vendorPackage.name,
        w: {
          handle: wedding.handle,
          weddingDate: wedding.weddingDate,
          region: wedding.region,
          venueName: wedding.venueName,
          budget: wedding.budgetTotalAgorot,
        },
        contacted: sql<boolean>`coalesce(${coupleWroteSql(ownerUserId)}, false)`,
      })
      .from(lead)
      .leftJoin(vendorPackage, eq(vendorPackage.id, lead.packageId))
      .leftJoin(wedding, eq(wedding.id, lead.weddingId))
      .leftJoin(conversation, leadConversationJoin)
      .where(eq(lead.id, id))
      .limit(1),
    db
      .select({
        p: leadPayment,
        receipt: sql<{ id: string; number: number } | null>`(
          select json_build_object('id', d.id, 'number', d.number) from ${clientDocument} d
          where d.lead_payment_id = "lead_payment"."id" and d.kind = 'receipt' and d.cancelled_at is null
          order by d.created_at desc limit 1)`,
      })
      .from(leadPayment)
      .where(eq(leadPayment.leadId, id))
      .orderBy(sql`coalesce(${leadPayment.dueDate}, ${leadPayment.paidAt}::date) asc nulls last`),
    listEntries(vendorId, eq(availabilityEntry.leadId, id)),
  ]);
  return {
    ...item,
    clientPhone: row!.l.clientPhone,
    clientEmail: row!.l.clientEmail,
    clientAddress: row!.l.clientAddress,
    clientIdNumber: row!.l.clientIdNumber,
    notes: row!.l.notes,
    packageName: row!.packageName,
    weddingId: row!.l.weddingId,
    couple: row!.l.weddingId
      ? {
          handle: row!.w?.handle ?? null,
          weddingDate: row!.w?.weddingDate ?? null,
          region: row!.w?.region ?? null,
          venueName: row!.w?.venueName ?? null,
          budgetTotalAgorot: row!.contacted ? (row!.w?.budget ?? null) : null,
          contacted: row!.contacted,
        }
      : null,
    createdAt: row!.l.createdAt.toISOString(),
    payments: payments.map(({ p, receipt }) => ({
      id: p.id,
      title: p.title,
      amountAgorot: p.amountAgorot,
      dueDate: p.dueDate,
      paidAt: p.paidAt?.toISOString() ?? null,
      note: p.note,
      method: (p.method as LeadPaymentDTO['method']) ?? null,
      receipt,
    })),
    calendar,
  };
}

async function ownLead(vendorId: string, id: string) {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(lead).where(and(eq(lead.id, id), eq(lead.vendorId, vendorId)));
  return row ?? null;
}

/**
 * Calendar writes. Booked entries may overlap (the vendor decides; the app shows a soft notice),
 * so only the end-after-start check can fail here.
 */
async function calendarWrite(reply: FastifyReply, run: () => Promise<unknown>) {
  try {
    return await run();
  } catch (err) {
    if (isCheckViolation(err)) return badRequest(reply, 'שעת הסיום לפני שעת ההתחלה', 'endsAt');
    throw err;
  }
}

// ---------- couple lookup ----------

type CoupleRow = {
  wedding_id: string;
  names: string;
  wedding_date: string | null;
  region: string | null;
  handle: string | null;
  lead_id: string | null;
  conversation_id: string | null;
};

/** Safe card fields only: names, date, region, handle — never contact details. */
const coupleSelect = (vendorId: string) => sql`
  select w.id as wedding_id, w.partner1_name || ' ו' || w.partner2_name as names,
    w.wedding_date::text as wedding_date, w.region, w.handle,
    (select l.id from lead l where l.vendor_id = ${vendorId} and l.wedding_id = w.id) as lead_id,
    (select c.id from conversation c where c.vendor_id = ${vendorId} and c.wedding_id = w.id) as conversation_id
  from wedding w`;

const coupleItem = (r: CoupleRow): CoupleSearchItem => ({
  weddingId: r.wedding_id,
  names: r.names,
  weddingDate: r.wedding_date,
  region: r.region,
  handle: r.handle,
  leadId: r.lead_id,
  conversationId: r.conversation_id,
});

/** New threads a vendor may open per 24 hours by writing first. */
const OUTREACH_PER_DAY = 20;

/** Exact lookups per vendor per 10 minutes (no guessing handles in bulk). */
const LOOKUP_LIMIT = 30;
const LOOKUP_WINDOW_MS = 10 * 60_000;
const lookups = new Map<string, number[]>();
function lookupAllowed(vendorId: string) {
  const now = Date.now();
  const recent = (lookups.get(vendorId) ?? []).filter((t) => now - t < LOOKUP_WINDOW_MS);
  if (recent.length >= LOOKUP_LIMIT) {
    lookups.set(vendorId, recent);
    return false;
  }
  recent.push(now);
  lookups.set(vendorId, recent);
  return true;
}

// ---------- routes ----------

export async function crmRoutes(app: FastifyInstance) {
  /**
   * Find a couple registered in SOON (to add as a client or link to a calendar entry).
   * Matches the exact handle or wedding ID, partner names (only couples who already know this
   * vendor or joined the community), or an exact email / phone. Returns no contact details.
   */
  app.get<{ Querystring: { q?: string } }>('/api/couples/search', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const q = (request.query.q ?? '').trim().slice(0, 80);
    if (q.length < 2) return [];
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const digits = q.replace(/\D/g, '');
    const handle = normalizeHandle(q);
    const rows = await db.execute<CoupleRow>(sql`
      ${coupleSelect(ctx.vendor.id)}
      where (
          (w.partner1_name ilike ${like} or w.partner2_name ilike ${like} or (w.partner1_name || ' ו' || w.partner2_name) ilike ${like})
          -- Names only find couples who already know this vendor, or who joined the community.
          and (w.community_opt_in
            or exists (select 1 from lead l where l.vendor_id = ${ctx.vendor.id} and l.wedding_id = w.id)
            or exists (select 1 from conversation c where c.vendor_id = ${ctx.vendor.id} and c.wedding_id = w.id))
        )
        -- The couple's exact handle or wedding ID (they shared it with the vendor).
        ${isValidHandle(handle) ? sql`or w.handle = ${handle}` : sql``}
        ${isUuid(q) ? sql`or w.id = ${q}::uuid` : sql``}
        -- Any couple by their exact email or phone (the vendor already has it).
        or exists (select 1 from wedding_member m join "user" u on u.id = m.user_id
          where m.wedding_id = w.id and (lower(u.email) = lower(${q})
            ${digits.length >= 9 ? sql`or regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') like ${`%${digits.slice(-9)}`}` : sql``}))
      order by w.wedding_date asc nulls last
      limit 15`);
    return rows.rows.map(coupleItem);
  });

  /**
   * "Find a new client": one couple by their exact handle (or wedding ID). No partial matches
   * and no listing, so vendors can't browse couples. Rate-limited per vendor.
   */
  app.get<{ Querystring: { q?: string } }>('/api/couples/lookup', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!lookupAllowed(ctx.vendor.id)) return reply.status(429).send({ error: 'יותר מדי חיפושים. נסו שוב בעוד כמה דקות.' });
    const raw = (request.query.q ?? '').trim().slice(0, 80);
    const handle = normalizeHandle(raw);
    const where = isUuid(raw) ? sql`w.id = ${raw}::uuid` : isValidHandle(handle) ? sql`w.handle = ${handle}` : null;
    if (!where) return badRequest(reply, 'הזינו שם משתמש של זוג (למשל dana-yoav-4821) או מספר זוג', 'q');
    const rows = await db.execute<CoupleRow>(sql`${coupleSelect(ctx.vendor.id)} where ${where} limit 1`);
    const row = rows.rows[0];
    if (!row) return notFound(reply, 'לא מצאנו זוג עם שם המשתמש הזה. בדקו את האיות מול הזוג.');
    return coupleItem(row);
  });

  /**
   * The vendor writes first to a couple found by handle: opens (or reuses) the one thread and
   * the client card, then posts the message. New threads are capped per day against spam.
   */
  app.post('/api/couples/contact', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(coupleContactSchema, request.body, reply);
    if (!b) return;
    const [w] = await db
      .select({ id: wedding.id, venueName: wedding.venueName, weddingDate: wedding.weddingDate })
      .from(wedding)
      .where(eq(wedding.id, b.weddingId));
    if (!w) return notFound(reply);
    if (await chatBlocked(ctx.vendor.id, w.id)) return reply.status(403).send({ error: BLOCKED_CHAT_ERROR });
    const existing = await db.$count(conversation, and(eq(conversation.vendorId, ctx.vendor.id), eq(conversation.weddingId, w.id)));
    if (!existing) {
      // Threads this vendor opened by writing first in the last 24 hours (couples' inquiries don't count).
      const opened = await db.$count(
        conversation,
        and(
          eq(conversation.vendorId, ctx.vendor.id),
          gte(conversation.createdAt, new Date(Date.now() - 86_400_000)),
          sql`(select m.sender_user_id from ${message} m where m.conversation_id = ${conversation.id} order by m.created_at asc limit 1) = ${ctx.user.id}`,
        ),
      );
      if (opened >= OUTREACH_PER_DAY) return reply.status(429).send({ error: 'הגעתם למכסת הפניות היזומות להיום. אפשר להמשיך מחר.' });
    }
    // The vendor asked for this couple as a client, whatever the auto-add setting says.
    const conversationId = await openThread({ id: ctx.vendor.id, settings: { autoLeadFromInquiry: true } }, w, { eventDate: w.weddingDate });
    await postMessage(conversationId, ctx.user.id, b.message, 'vendor');
    const [c] = await db.select({ leadId: conversation.leadId }).from(conversation).where(eq(conversation.id, conversationId));
    if (c?.leadId) await db.update(lead).set({ status: 'contacted' }).where(and(eq(lead.id, c.leadId), eq(lead.status, 'new')));
    return reply.status(201).send({ conversationId, leadId: c?.leadId ?? null });
  });

  /** Add a registered couple as a client (or open the existing client card). */
  app.post('/api/leads/from-wedding', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(leadFromWeddingSchema, request.body, reply);
    if (!b) return;
    const id = await leadForWedding(ctx.vendor.id, b.weddingId);
    if (!id) return notFound(reply);
    return reply.status(201).send({ leadId: id });
  });

  // ----- leads -----
  app.get<{ Querystring: { status?: string; q?: string } }>('/api/leads', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const { status, q } = request.query;
    const where = and(
      (LEAD_STATUSES as readonly string[]).includes(status ?? '') ? eq(lead.status, status as LeadStatus) : undefined,
      q?.trim()
        ? or(ilike(clientNameSql, `%${q.trim()}%`), ilike(lead.clientPhone, `%${q.trim()}%`), ilike(lead.location, `%${q.trim()}%`))
        : undefined,
    );
    const [items, counts, [receipts], [contracts]] = await Promise.all([
      listLeads(ctx.vendor.id, ctx.user.id, where),
      db.select({ status: lead.status, n: count() }).from(lead).where(eq(lead.vendorId, ctx.vendor.id)).groupBy(lead.status),
      db
        .select({ n: count() })
        .from(clientDocument)
        .where(and(eq(clientDocument.vendorId, ctx.vendor.id), eq(clientDocument.kind, 'receipt'), isNull(clientDocument.cancelledAt))),
      db
        .select({ n: count() })
        .from(contract)
        .where(and(eq(contract.vendorId, ctx.vendor.id), sql`${contract.status} <> 'cancelled'`)),
    ]);
    const result: LeadsDTO = {
      items,
      counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
      docCounts: { receipts: Number(receipts?.n ?? 0), contracts: Number(contracts?.n ?? 0) },
    };
    return result;
  });

  /**
   * A client who isn't in the app (spec §14.1). A deposit the client already paid is saved as a
   * paid payment in the same transaction; its id comes back as `depositPaymentId` (for "issue a
   * receipt?" in the app).
   */
  app.post('/api/leads', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(leadCreateSchema, request.body, reply);
    if (!b) return;
    const status = b.status ?? 'new';
    const { leadId, depositPaymentId } = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(lead)
        .values({
          vendorId: ctx.vendor.id,
          source: 'manual',
          status,
          bookedAt: status === 'booked' || status === 'completed' ? new Date() : null,
          clientName: b.clientName,
          clientPhone: b.clientPhone ?? null,
          clientEmail: b.clientEmail ?? null,
          clientAddress: b.clientAddress ?? null,
          clientIdNumber: b.clientIdNumber ?? null,
          eventDate: b.eventDate ?? null,
          location: b.location ?? null,
          guestCount: b.guestCount ?? null,
          quotedPriceAgorot: b.quotedPrice ?? null,
          notes: b.notes ?? null,
          nextAction: b.nextAction ?? null,
          nextActionAt: b.nextActionAt ? new Date(b.nextActionAt) : null,
        })
        .returning({ id: lead.id });
      let paymentId: string | null = null;
      if (b.deposit) {
        const [p] = await tx
          .insert(leadPayment)
          .values({
            leadId: row!.id,
            title: 'מקדמה',
            amountAgorot: b.deposit.amount,
            paidAt: paidOnToInstant(b.deposit.paidOn ?? todayIso()),
            method: b.deposit.method ?? null,
          })
          .returning({ id: leadPayment.id });
        paymentId = p!.id;
        await syncReportedPayment(tx, paymentId);
      }
      return { leadId: row!.id, depositPaymentId: paymentId };
    });
    const detail = await loadLead(ctx.vendor.id, ctx.user.id, leadId);
    // Added as already booked: the same follow-ups as moving a client to "booked" (a new client
    // has no contract and no calendar slot yet).
    const booked = status === 'booked';
    return reply.status(201).send({ ...detail, depositPaymentId, suggestCalendar: booked, suggestContract: booked });
  });

  app.get<{ Params: { id: string } }>('/api/leads/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const detail = await loadLead(ctx.vendor.id, ctx.user.id, request.params.id);
    return detail ?? notFound(reply);
  });

  /**
   * Update a lead. Moving to "booked" returns `suggestCalendar` when the lead has no booked
   * slot yet — the app then offers a prefilled "add to calendar" (spec §11) — and
   * `suggestContract` when it has no contract yet. Nothing is created without the vendor's
   * confirmation.
   */
  app.patch<{ Params: { id: string } }>('/api/leads/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current) return notFound(reply);
    const b = await parseBody(leadUpdateSchema, request.body, reply);
    if (!b) return;
    if (current.weddingId && (b.clientName !== undefined || b.clientEmail !== undefined)) {
      return badRequest(reply, 'פרטי זוג רשום מתעדכנים מהפרופיל שלו');
    }
    const set: Partial<typeof lead.$inferInsert> = {};
    if (b.status !== undefined) set.status = b.status;
    // First time the deal closes: stamp it for the weekly "deals" statistic.
    if (b.status === 'booked' && !current.bookedAt) set.bookedAt = new Date();
    if (b.clientName !== undefined) set.clientName = b.clientName;
    if (b.clientPhone !== undefined) set.clientPhone = b.clientPhone;
    if (b.clientEmail !== undefined) set.clientEmail = b.clientEmail;
    if (b.clientAddress !== undefined) set.clientAddress = b.clientAddress;
    if (b.clientIdNumber !== undefined) set.clientIdNumber = b.clientIdNumber;
    if (b.eventDate !== undefined) set.eventDate = b.eventDate;
    if (b.location !== undefined) set.location = b.location;
    if (b.guestCount !== undefined) set.guestCount = b.guestCount;
    if (b.quotedPrice !== undefined) set.quotedPriceAgorot = b.quotedPrice;
    if (b.notes !== undefined) set.notes = b.notes;
    if (b.nextAction !== undefined) set.nextAction = b.nextAction;
    if (b.nextActionAt !== undefined) set.nextActionAt = b.nextActionAt ? new Date(b.nextActionAt) : null;
    if (Object.keys(set).length) await db.update(lead).set(set).where(eq(lead.id, current.id));

    const detail = await loadLead(ctx.vendor.id, ctx.user.id, current.id);
    const becameBooked = b.status === 'booked' && current.status !== 'booked';
    const suggestCalendar = becameBooked && !detail!.calendar.some((e) => e.status === 'booked');
    let suggestContract = false;
    if (becameBooked) {
      const [c] = await db
        .select({ id: contract.id })
        .from(contract)
        .where(and(eq(contract.vendorId, ctx.vendor.id), eq(contract.leadId, current.id), sql`${contract.status} <> 'cancelled'`))
        .limit(1);
      suggestContract = !c;
    }
    return { ...detail, suggestCalendar, suggestContract };
  });

  app.delete<{ Params: { id: string } }>('/api/leads/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current) return notFound(reply);
    // Leads from couples in the app are part of a shared thread: close them, don't delete.
    if (current.source === 'app') return badRequest(reply, 'פנייה מזוג באפליקציה אפשר לסמן כלא רלוונטית, לא למחוק');
    await db.delete(lead).where(eq(lead.id, current.id));
    return { ok: true };
  });

  // ----- client payments -----
  // A paid payment on a registered couple's lead also updates the couple's budget (services/vendor-payments.ts).
  app.post<{ Params: { id: string } }>('/api/leads/:id/payments', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current) return notFound(reply);
    const b = await parseBody(leadPaymentInputSchema, request.body, reply);
    if (!b) return;
    const paymentId = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(leadPayment)
        .values({
          leadId: current.id,
          title: b.title,
          amountAgorot: b.amount,
          dueDate: b.dueDate ?? null,
          paidAt: b.paidOn ? paidOnToInstant(b.paidOn) : b.paid ? new Date() : null,
          method: b.method ?? null,
          note: b.note ?? null,
        })
        .returning({ id: leadPayment.id });
      await syncReportedPayment(tx, row!.id);
      return row!.id;
    });
    const detail = await loadLead(ctx.vendor.id, ctx.user.id, current.id);
    return reply.status(201).send({ ...detail, paymentId });
  });

  app.patch<{ Params: { id: string; pid: string } }>('/api/leads/:id/payments/:pid', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current || !isUuid(request.params.pid)) return notFound(reply);
    const b = await parseBody(leadPaymentUpdateSchema, request.body, reply);
    if (!b) return;
    const set: Partial<typeof leadPayment.$inferInsert> = {};
    if (b.title !== undefined) set.title = b.title;
    if (b.amount !== undefined) set.amountAgorot = b.amount;
    if (b.dueDate !== undefined) set.dueDate = b.dueDate;
    if (b.paid !== undefined) set.paidAt = b.paid ? new Date() : null;
    if (b.paidOn !== undefined) set.paidAt = b.paidOn ? paidOnToInstant(b.paidOn) : null;
    if (b.method !== undefined) set.method = b.method;
    if (b.note !== undefined) set.note = b.note;
    const found = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(leadPayment)
        .set(set)
        .where(and(eq(leadPayment.id, request.params.pid), eq(leadPayment.leadId, current.id)))
        .returning({ id: leadPayment.id });
      if (row) await syncReportedPayment(tx, row.id);
      return Boolean(row);
    });
    if (!found) return notFound(reply);
    return loadLead(ctx.vendor.id, ctx.user.id, current.id);
  });

  app.delete<{ Params: { id: string; pid: string } }>('/api/leads/:id/payments/:pid', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current || !isUuid(request.params.pid)) return notFound(reply);
    // The couple's mirror goes with it (wedding_payment.lead_payment_id cascades).
    await db.delete(leadPayment).where(and(eq(leadPayment.id, request.params.pid), eq(leadPayment.leadId, current.id)));
    return loadLead(ctx.vendor.id, ctx.user.id, current.id);
  });

  /**
   * The dashboard's "issue a receipt?" reminder: "later" hides it for this client for a week,
   * "never" turns receipt reminders off (settings.receiptNudges; back on in the settings).
   */
  app.post<{ Params: { id: string } }>('/api/leads/:id/receipt-nudge', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const current = await ownLead(ctx.vendor.id, request.params.id);
    if (!current) return notFound(reply);
    const b = await parseBody(receiptNudgeSchema, request.body, reply);
    if (!b) return;
    if (b.action === 'later') {
      await db.update(lead).set({ receiptNudgeDismissedAt: new Date() }).where(eq(lead.id, current.id));
    } else {
      const off: Partial<VendorSettings> = { receiptNudges: false };
      await db
        .update(vendor)
        .set({ settings: sql`coalesce(${vendor.settings}, '{}'::jsonb) || ${JSON.stringify(off)}::jsonb` })
        .where(eq(vendor.id, ctx.vendor.id));
    }
    return { ok: true };
  });

  // ----- calendar -----
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/calendar', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const { from: qFrom, to: qTo } = request.query;
    const from = isIsoDate(qFrom) ? qFrom : addDays(todayIso(), -40);
    const to = isIsoDate(qTo) ? qTo : addDays(todayIso(), 400);
    return listEntries(
      ctx.vendor.id,
      and(lt(availabilityEntry.startsAt, dayBounds(to).end), gte(availabilityEntry.endsAt, dayBounds(from).start)),
    );
  });

  app.post('/api/calendar', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(calendarEntryInputSchema, request.body, reply);
    if (!b) return;
    if (b.leadId && !(await ownLead(ctx.vendor.id, b.leadId))) return badRequest(reply, 'Unknown lead', 'leadId');
    // Picking a registered couple links (or creates) their lead, so the entry shows under the client too.
    let leadId = b.leadId ?? null;
    if (b.weddingId && !leadId) {
      leadId = await leadForWedding(ctx.vendor.id, b.weddingId);
      if (!leadId) return badRequest(reply, 'Unknown couple', 'weddingId');
    }
    const weddingId = b.weddingId ?? (leadId ? await weddingOfLead(leadId) : null);
    return calendarWrite(reply, async () => {
      const [row] = await db
        .insert(availabilityEntry)
        .values({
          vendorId: ctx.vendor.id,
          status: b.status,
          kind: b.kind,
          startsAt: new Date(b.startsAt),
          endsAt: new Date(b.endsAt),
          title: b.title ?? null,
          location: b.location ?? null,
          note: b.note ?? null,
          leadId,
          weddingId,
          depositAgorot: b.deposit ?? null,
        })
        .returning({ id: availabilityEntry.id });
      void syncCalendarEntry(ctx.vendor.id, row!.id, request.log);
      const [entry] = await listEntries(ctx.vendor.id, eq(availabilityEntry.id, row!.id));
      return reply.status(201).send(entry);
    });
  });

  app.patch<{ Params: { id: string } }>('/api/calendar/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(calendarEntryUpdateSchema, request.body, reply);
    if (!b) return;
    if (b.leadId && !(await ownLead(ctx.vendor.id, b.leadId))) return badRequest(reply, 'Unknown lead', 'leadId');
    const set: Partial<typeof availabilityEntry.$inferInsert> = {};
    if (b.status !== undefined) set.status = b.status;
    if (b.kind !== undefined) set.kind = b.kind;
    if (b.startsAt !== undefined) set.startsAt = new Date(b.startsAt);
    if (b.endsAt !== undefined) set.endsAt = new Date(b.endsAt);
    if (b.title !== undefined) set.title = b.title;
    if (b.location !== undefined) set.location = b.location;
    if (b.note !== undefined) set.note = b.note;
    if (b.leadId !== undefined) {
      set.leadId = b.leadId;
      if (b.weddingId === undefined) set.weddingId = b.leadId ? await weddingOfLead(b.leadId) : null;
    }
    if (b.weddingId !== undefined) {
      set.weddingId = b.weddingId;
      if (b.weddingId && !b.leadId) {
        const l = await leadForWedding(ctx.vendor.id, b.weddingId);
        if (!l) return badRequest(reply, 'Unknown couple', 'weddingId');
        set.leadId = l;
      }
    }
    if (b.deposit !== undefined) set.depositAgorot = b.deposit;
    return calendarWrite(reply, async () => {
      const [row] = await db
        .update(availabilityEntry)
        .set(set)
        .where(and(eq(availabilityEntry.id, request.params.id), eq(availabilityEntry.vendorId, ctx.vendor.id)))
        .returning({ id: availabilityEntry.id });
      if (!row) return notFound(reply);
      void syncCalendarEntry(ctx.vendor.id, row.id, request.log);
      const [entry] = await listEntries(ctx.vendor.id, eq(availabilityEntry.id, row.id));
      return entry;
    });
  });

  app.delete<{ Params: { id: string } }>('/api/calendar/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const [row] = await db
      .delete(availabilityEntry)
      .where(and(eq(availabilityEntry.id, request.params.id), eq(availabilityEntry.vendorId, ctx.vendor.id)))
      .returning({ id: availabilityEntry.id });
    if (row) void deleteCalendarEntry(ctx.vendor.id, row.id, request.log);
    return row ? { ok: true } : notFound(reply);
  });

  /** One-way export to Google / Apple Calendar as an .ics file (spec §11). */
  app.get<{ Params: { id: string } }>('/api/calendar/:id/ics', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const [e] = await listEntries(ctx.vendor.id, eq(availabilityEntry.id, request.params.id));
    if (!e) return notFound(reply);
    const summary = e.title ?? e.coupleNames ?? e.clientName ?? 'SOON';
    const description = [e.clientName, e.clientPhone, e.note].filter(Boolean).join('\n');
    const ics = icsDocument([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SOON//Calendar//HE',
      'METHOD:PUBLISH',
      ...icsEvent(e, { stamp: icsUtc(new Date()), summary, description }),
      'END:VCALENDAR',
    ]);
    return reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="soon-${e.id.slice(0, 8)}.ics"`)
      .send(ics);
  });

  // ----- dashboard (spec §9) -----
  app.get('/api/vendors/me/dashboard', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const vid = ctx.vendor.id;
    const today = todayIso();
    const now = new Date();
    const yearStart = `${today.slice(0, 4)}-01-01`;

    const receiptNudges = ctx.vendor.settings?.receiptNudges !== false;
    const [[leadStats], [views], series, [saves], [revenue], [collected], [rating], upcoming, followUps, unread, receiptDue] = await Promise.all([
      db
        .select({
          newLeads: sql<number>`count(*) filter (where ${lead.status} = 'new')::int`,
          active: sql<number>`count(*) filter (where ${inArray(lead.status, ACTIVE_LEAD_STATUSES)})::int`,
        })
        .from(lead)
        .where(eq(lead.vendorId, vid)),
      db
        .select({
          d30: sql<number>`coalesce(sum(${vendorStatDaily.views}) filter (where ${vendorStatDaily.day} > ${addDays(today, -30)}), 0)::int`,
          d7: sql<number>`coalesce(sum(${vendorStatDaily.views}) filter (where ${vendorStatDaily.day} > ${addDays(today, -7)}), 0)::int`,
        })
        .from(vendorStatDaily)
        .where(eq(vendorStatDaily.vendorId, vid)),
      db
        .select({ day: vendorStatDaily.day, views: vendorStatDaily.views })
        .from(vendorStatDaily)
        .where(and(eq(vendorStatDaily.vendorId, vid), gte(vendorStatDaily.day, addDays(today, -29))))
        .orderBy(asc(vendorStatDaily.day)),
      db.select({ n: count() }).from(savedVendor).where(eq(savedVendor.vendorId, vid)),
      db
        .select({ v: sql<number>`coalesce(sum(${lead.quotedPriceAgorot}), 0)::int` })
        .from(lead)
        .where(and(eq(lead.vendorId, vid), inArray(lead.status, CLOSED_LEAD_STATUSES), gte(lead.eventDate, yearStart))),
      db
        .select({ v: sql<number>`coalesce(sum(${leadPayment.amountAgorot}), 0)::int` })
        .from(leadPayment)
        .innerJoin(lead, eq(lead.id, leadPayment.leadId))
        .where(and(eq(lead.vendorId, vid), isNotNull(leadPayment.paidAt))),
      db
        .select({ avg: sql<number | null>`round(avg(${review.rating})::numeric, 1)`, n: count() })
        .from(review)
        .where(and(eq(review.vendorId, vid), eq(review.status, 'published'))),
      listEntries(vid, and(gte(availabilityEntry.endsAt, now), inArray(availabilityEntry.status, ['booked', 'pending'])), 6),
      listLeads(
        vid,
        ctx.user.id,
        and(isNotNull(lead.nextActionAt), lt(lead.nextActionAt, new Date(now.getTime() + 3 * 86_400_000)), inArray(lead.status, ACTIVE_LEAD_STATUSES)),
      ),
      unreadTotal({ side: 'vendor', vendorId: vid }, ctx.user.id),
      // "Was {name}'s event paid? Let's issue a receipt": events 3–90 days ago, no receipt, not
      // snoozed in the last week. Oldest first; the app asks about one per open.
      receiptNudges
        ? db
            .select({ leadId: lead.id, clientName: clientNameSql, eventDate: sql<string>`${lead.eventDate}::text` })
            .from(lead)
            .leftJoin(wedding, eq(wedding.id, lead.weddingId))
            .where(
              and(
                eq(lead.vendorId, vid),
                inArray(lead.status, ['booked', 'completed']),
                gte(lead.eventDate, addDays(today, -90)),
                lt(lead.eventDate, addDays(today, -2)),
                or(isNull(lead.receiptNudgeDismissedAt), lt(lead.receiptNudgeDismissedAt, new Date(now.getTime() - 7 * 86_400_000))),
                sql`not ${leadHasReceiptSql}`,
              ),
            )
            .orderBy(asc(lead.eventDate))
            .limit(5)
        : Promise.resolve([] as VendorDashboardDTO['receiptDue']),
    ]);

    const [booked] = await db
      .select({
        upcomingEvents: sql<number>`count(*) filter (where ${availabilityEntry.kind} = 'event')::int`,
        dates: sql<number>`count(distinct (${availabilityEntry.startsAt} at time zone 'Asia/Jerusalem')::date)::int`,
      })
      .from(availabilityEntry)
      .where(and(eq(availabilityEntry.vendorId, vid), eq(availabilityEntry.status, 'booked'), gte(availabilityEntry.endsAt, now)));

    const dto: VendorDashboardDTO = {
      newLeads: leadStats?.newLeads ?? 0,
      activeClients: leadStats?.active ?? 0,
      upcomingEvents: booked?.upcomingEvents ?? 0,
      bookedDates: booked?.dates ?? 0,
      unreadMessages: unread,
      views30: views?.d30 ?? 0,
      views7: views?.d7 ?? 0,
      saves: Number(saves?.n ?? 0),
      bookedRevenueAgorot: revenue?.v ?? 0,
      collectedAgorot: collected?.v ?? 0,
      reviewAvg: rating?.avg == null ? null : Number(rating.avg),
      reviewCount: Number(rating?.n ?? 0),
      upcoming,
      followUps: followUps.sort((a, b) => (a.nextActionAt ?? '').localeCompare(b.nextActionAt ?? '')).slice(0, 5),
      viewsSeries: series,
      receiptDue,
    };
    return dto;
  });
}
