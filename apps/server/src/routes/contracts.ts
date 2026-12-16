/**
 * Contracts (spec §12).
 *  - Vendor: templates, contracts per client (filled from the client card), send for signature
 *    (a card in the couple's chat + a link for clients outside the app), cancel, duplicate,
 *    AI edits / drafts / import, a saved signature.
 *  - Couple: the contracts their vendors sent them.
 *  - Anyone with the link: read and sign (/sign/<token> in the app), print / save as PDF.
 *
 * A contract body keeps its {{fields}}. Their values are the client card / business values
 * (`defaults`, live while a draft) and the vendor's own values (`contract.fields`). Sending fixes
 * the values in `fields`; signing stores the final text (empty fields as fill-in lines), its
 * SHA-256, the drawn signature, name, ID number, time and IP. Sending and signing also move the
 * client to "booked" in the CRM and put the event in the calendar.
 */
import { createHash, randomBytes } from 'node:crypto';

import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  aiDraftSchema,
  aiEditSchema,
  aiImportSchema,
  APP_TIME_ZONE,
  blankOut,
  categoryLabel,
  cleanFieldValue,
  cleanTitle,
  CONTRACT_FIELD_LABELS as F,
  CONTRACT_STATUS_LABELS,
  CONTRACT_STATUSES,
  contractCreateSchema,
  contractSendSchema,
  contractSignSchema,
  contractTemplateInputSchema,
  contractUpdateSchema,
  dateHe,
  effectiveFields,
  fieldInfo,
  fieldsIn,
  fillFields,
  formatAgorot,
  isValidIsraeliId,
  leadUpdateSchema,
  maskIdNumber,
  missingFields,
  parseDateHe,
  parseDocument,
  parseMoney,
  parseTimeHe,
  publicText,
  sanitizeDocument,
  SIGNER_FIELDS,
  STARTER_TEMPLATES,
  todayIso,
  type ContractAutomation,
  type ContractDTO,
  type ContractListItem,
  type ContractSaveResult,
  type ContractSendResult,
  type ContractStatus,
  type ContractTemplateDTO,
  type CoupleContractItem,
  type PublicContractDTO,
  type Signature,
} from '@soon/shared';

import { db } from '../db';
import { availabilityEntry, contract, contractTemplate, lead, leadPayment, user, vendor, vendorPackage, wedding, weddingMember } from '../db/schema';
import { badRequest, conflict, isUuid, notFound } from '../http';
import { aiAvailable, aiDraft, AiError, aiEdit, aiImport, takeAiQuota } from '../services/contract-ai';
import { getUser, parseBody, requireOwnVendor, requireWedding } from '../session';
import { openThread, postMessage } from './conversations';
import { syncCalendarEntry } from './google-calendar';
import { isWeddingMember } from './wedding-site';

type ContractRow = typeof contract.$inferSelect;
type VendorRow = typeof vendor.$inferSelect;
type LeadRow = typeof lead.$inferSelect;

const iso = (d: Date | null) => d?.toISOString() ?? null;
const newToken = () => randomBytes(18).toString('base64url');
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Default hours of an event the vendor gave no times for. */
const DEFAULT_START = '18:00';
const DEFAULT_END = '23:30';

function toListItem(r: ContractRow): ContractListItem {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    clientName: r.clientName,
    eventDate: r.eventDate,
    leadId: r.leadId,
    createdAt: r.createdAt.toISOString(),
    sentAt: iso(r.sentAt),
    signedAt: iso(r.signedAt),
  };
}

type Filled = NonNullable<Awaited<ReturnType<typeof fieldValues>>>;

/** The vendor's view of a contract. `filled` (the card values) is loaded when not given. */
async function contractDTO(r: ContractRow, v: VendorRow, filled?: Filled | null): Promise<ContractDTO> {
  const f = filled === undefined ? await fieldValues(v, r.leadId) : filled;
  return {
    ...toListItem(r),
    body: r.status === 'signed' && r.signedBody ? r.signedBody : r.body,
    templateId: r.templateId,
    weddingId: r.weddingId,
    clientPhone: r.clientPhone,
    clientEmail: r.clientEmail,
    fields: r.fields ?? {},
    defaults: r.status === 'draft' && f ? f.values : {},
    lead: f?.lead ? { id: f.lead.id, name: f.client.name ?? '', status: f.lead.status, app: Boolean(f.lead.weddingId) } : null,
    token: r.shareToken,
    viewedAt: iso(r.viewedAt),
    cancelledAt: iso(r.cancelledAt),
    vendorSignature: r.vendorSignature ?? null,
    signer:
      r.signedAt && r.signerSignature
        ? {
            name: r.signerName ?? '',
            idNumber: r.signerIdNumber,
            signature: r.signerSignature,
            signedAt: r.signedAt.toISOString(),
            ip: r.signerIp,
            hash: r.signedHash ?? '',
          }
        : null,
  };
}

/** Values for {{fields}} from the client card, the business and today ("" values are left out). */
async function fieldValues(v: VendorRow, leadId: string | null) {
  const values: Record<string, string | null | undefined> = {
    'שם העסק': v.businessName,
    'שם נותן השירות': v.contactFirstName ?? v.businessName,
    'ח.פ. / ע.מ.': v.taxId,
    'כתובת העסק': v.businessAddress,
    'טלפון העסק': v.phone,
    [F.today]: dateHe(todayIso()),
  };
  const client = { name: null as string | null, phone: null as string | null, email: null as string | null, eventDate: null as string | null, weddingId: null as string | null };
  const done = (l: LeadRow | null) => ({ values: compact(values), client, lead: l });
  if (!leadId) return done(null);

  const [row] = await db
    .select({
      lead,
      w: wedding,
      pkgName: vendorPackage.name,
      pkgPrice: vendorPackage.priceAgorot,
      pkgDescription: vendorPackage.description,
      pkgIncludes: vendorPackage.includes,
    })
    .from(lead)
    .leftJoin(wedding, eq(wedding.id, lead.weddingId))
    .leftJoin(vendorPackage, eq(vendorPackage.id, lead.packageId))
    .where(and(eq(lead.id, leadId), eq(lead.vendorId, v.id)));
  if (!row) return null;
  const l = row.lead;
  const name = l.clientName ?? (row.w ? `${row.w.partner1Name} ו${row.w.partner2Name}` : null);
  const eventDate = l.eventDate ?? row.w?.weddingDate ?? null;

  const [deposits, payments, slots] = await Promise.all([
    db
      .select({ d: availabilityEntry.depositAgorot })
      .from(availabilityEntry)
      .where(and(eq(availabilityEntry.leadId, l.id), isNotNull(availabilityEntry.depositAgorot)))
      .orderBy(asc(availabilityEntry.startsAt))
      .limit(1),
    db.select({ title: leadPayment.title, amount: leadPayment.amountAgorot }).from(leadPayment).where(eq(leadPayment.leadId, l.id)).orderBy(asc(leadPayment.createdAt)),
    db
      .select({ s: availabilityEntry.startsAt, e: availabilityEntry.endsAt })
      .from(availabilityEntry)
      .where(and(eq(availabilityEntry.leadId, l.id), eq(availabilityEntry.status, 'booked'), eq(availabilityEntry.kind, 'event')))
      .orderBy(asc(availabilityEntry.startsAt))
      .limit(1),
  ]);
  // An app inquiry has no phone / email on the lead: take them from the couple's account.
  let phone = l.clientPhone;
  let email = l.clientEmail;
  if (l.weddingId && (!phone || !email)) {
    const members = await db
      .select({ phone: user.phone, email: user.email })
      .from(weddingMember)
      .innerJoin(user, eq(user.id, weddingMember.userId))
      .where(eq(weddingMember.weddingId, l.weddingId))
      .orderBy(asc(weddingMember.createdAt));
    phone ||= members.find((m) => m.phone)?.phone ?? null;
    email ||= members.find((m) => m.email)?.email ?? null;
  }
  const total = l.quotedPriceAgorot ?? row.pkgPrice ?? null;
  const deposit = deposits[0]?.d ?? payments.find((p) => p.title.includes('מקדמה'))?.amount ?? null;
  // Hours of the booked event (an all-day entry gives none).
  const slot = slots[0];
  const start = slot ? hhmm.format(slot.s) : null;
  const end = slot ? hhmm.format(slot.e) : null;
  const allDay = start === '00:00' && end === '00:00';

  Object.assign(values, {
    [F.clientName]: name,
    [F.clientPhone]: phone,
    [F.clientEmail]: email,
    [F.eventDate]: dateHe(eventDate),
    [F.location]: l.location ?? row.w?.venueName ?? null,
    [F.start]: allDay ? null : start,
    [F.end]: allDay ? null : end,
    'מספר מוזמנים': l.guestCount ? String(l.guestCount) : null,
    [F.packageName]: row.pkgName,
    [F.details]: row.pkgIncludes?.length ? row.pkgIncludes.join(', ') : row.pkgDescription,
    [F.total]: total != null ? formatAgorot(total) : null,
    [F.deposit]: deposit != null ? formatAgorot(deposit) : null,
    [F.balance]: total != null && deposit != null ? formatAgorot(Math.max(total - deposit, 0)) : null,
    [F.idNumber]: l.clientIdNumber,
    [F.address]: l.clientAddress,
  });
  Object.assign(client, { name, phone, email, eventDate, weddingId: l.weddingId });
  return done(l);
}

function compact(values: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) if (v?.trim()) out[k] = v.trim();
  return out;
}

/**
 * Field values as saved: clean labels and values ("" stays: "leave this field empty"). Amounts,
 * dates and times the app knows are written the same way as the card values ("‏12,000 ₪", 12.8.2027).
 */
function cleanFields(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(fields)) {
    const label = cleanTitle(k).slice(0, 60);
    if (!label) continue;
    const value = cleanFieldValue(v);
    const kind = fieldInfo(label).kind;
    const money = kind === 'money' ? parseMoney(value) : null;
    const date = kind === 'date' ? parseDateHe(value) : null;
    const time = kind === 'time' ? parseTimeHe(value) : null;
    out[label] = money != null ? formatAgorot(money) : date ? dateHe(date) : (time ?? value);
  }
  return out;
}

/** The vendor's own values only (fixed values that equal the card values go back to following it). */
function unbake(fields: Record<string, string>, defaults: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(fields).filter(([k, val]) => k !== F.today && defaults[k] !== val));
}

/** Client details on the contract row (list, search, chat) from the field values. */
function clientColumns(eff: Record<string, string>, filled: Filled | null, fallbackName: string) {
  return {
    clientName: (eff[F.clientName] || filled?.client.name || fallbackName || '').slice(0, 160),
    clientPhone: eff[F.clientPhone] || null,
    clientEmail: eff[F.clientEmail] || null,
    eventDate: parseDateHe(eff[F.eventDate]) ?? filled?.client.eventDate ?? null,
  };
}

/**
 * Save the vendor's own values for client details to the client card. Only valid values that
 * differ from the card are written; a SOON couple's name and email come from their profile.
 * Returns the labels that were saved.
 */
async function syncLeadFromFields(l: LeadRow, fields: Record<string, string>): Promise<string[]> {
  const set: Partial<typeof lead.$inferInsert> = {};
  const saved: string[] = [];
  const val = (label: string) => fields[label]?.trim() || null;
  const shape = leadUpdateSchema.shape;

  const name = val(F.clientName);
  if (name && !l.weddingId && name !== l.clientName && shape.clientName.safeParse(name).success) {
    set.clientName = name;
    saved.push(F.clientName);
  }
  const phone = shape.clientPhone.safeParse(val(F.clientPhone));
  if (phone.success && phone.data && phone.data !== l.clientPhone) {
    set.clientPhone = phone.data;
    saved.push(F.clientPhone);
  }
  const email = shape.clientEmail.safeParse(val(F.clientEmail));
  if (!l.weddingId && email.success && email.data && email.data.toLowerCase() !== l.clientEmail?.toLowerCase()) {
    set.clientEmail = email.data;
    saved.push(F.clientEmail);
  }
  const idNumber = shape.clientIdNumber.safeParse(val(F.idNumber));
  if (idNumber.success && idNumber.data && idNumber.data !== l.clientIdNumber) {
    set.clientIdNumber = idNumber.data;
    saved.push(F.idNumber);
  }
  const address = shape.clientAddress.safeParse(val(F.address));
  if (address.success && address.data && address.data !== l.clientAddress) {
    set.clientAddress = address.data;
    saved.push(F.address);
  }
  const date = parseDateHe(val(F.eventDate));
  if (date && date !== l.eventDate) {
    set.eventDate = date;
    saved.push(F.eventDate);
  }
  const location = shape.location.safeParse(val(F.location));
  if (location.success && location.data && location.data !== l.location) {
    set.location = location.data;
    saved.push(F.location);
  }
  const price = parseMoney(val(F.total));
  if (price != null && price !== l.quotedPriceAgorot) {
    set.quotedPriceAgorot = price;
    saved.push(F.total);
  }
  if (saved.length) await db.update(lead).set(set).where(eq(lead.id, l.id));
  return saved;
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** An Israel wall-clock time on a date, `minutes` after its midnight (may pass into the next day). */
const israelTime = (day: string, minutes: number) => sql`((${day}::date + make_interval(mins => ${minutes}::int)) at time zone ${APP_TIME_ZONE})`;

/**
 * After sending / signing: the client is booked in the CRM (created from the contract when there
 * is no client card yet; never moved back from "booked" / "completed"), gets the event date when
 * the card has none, and the event is put in the calendar when the client has no booked event.
 * Best effort: a failure here never fails the send or the signature.
 */
async function bookFromContract(
  v: VendorRow,
  c: ContractRow,
  eff: Record<string, string>,
  log: FastifyBaseLogger,
  signer: { name?: string; idNumber?: string | null; address?: string | null } = {},
): Promise<ContractAutomation> {
  const out: ContractAutomation = {
    leadId: c.leadId,
    leadCreated: false,
    leadStatus: null,
    statusChanged: false,
    calendarAdded: false,
    calendarDate: null,
    depositAgorot: null,
  };
  try {
    const now = new Date();
    const date = parseDateHe(eff[F.eventDate]) ?? c.eventDate;
    const shape = leadUpdateSchema.shape;
    let l: LeadRow | null = null;
    if (c.leadId) [l = null] = await db.select().from(lead).where(and(eq(lead.id, c.leadId), eq(lead.vendorId, v.id)));
    if (!l && c.weddingId) [l = null] = await db.select().from(lead).where(and(eq(lead.vendorId, v.id), eq(lead.weddingId, c.weddingId)));

    if (!l) {
      const name = (eff[F.clientName] || c.clientName || signer.name || '').trim().slice(0, 120);
      if (!name) return out;
      const phone = shape.clientPhone.safeParse(eff[F.clientPhone] ?? null);
      const email = shape.clientEmail.safeParse(eff[F.clientEmail] ?? null);
      const idNumber = shape.clientIdNumber.safeParse(signer.idNumber ?? eff[F.idNumber] ?? null);
      const address = shape.clientAddress.safeParse(signer.address ?? eff[F.address] ?? null);
      const location = shape.location.safeParse(eff[F.location] ?? null);
      [l = null] = await db
        .insert(lead)
        .values({
          vendorId: v.id,
          weddingId: c.weddingId,
          source: c.weddingId ? 'app' : 'manual',
          status: 'booked',
          bookedAt: now,
          clientName: name,
          clientPhone: phone.success ? (phone.data ?? null) : null,
          clientEmail: email.success ? (email.data ?? null) : null,
          clientIdNumber: idNumber.success ? (idNumber.data ?? null) : null,
          clientAddress: address.success ? (address.data ?? null) : null,
          eventDate: date,
          location: location.success ? (location.data ?? null) : null,
          quotedPriceAgorot: parseMoney(eff[F.total]),
          notes: `נוצר מהחוזה "${cleanTitle(c.title)}"`,
        })
        .returning();
      out.leadCreated = true;
      out.statusChanged = true;
    } else {
      const set: Partial<typeof lead.$inferInsert> = {};
      if (l.status !== 'booked' && l.status !== 'completed') {
        set.status = 'booked';
        out.statusChanged = true;
      }
      if (!l.bookedAt) set.bookedAt = now;
      if (!l.eventDate && date) set.eventDate = date;
      const idNumber = shape.clientIdNumber.safeParse(signer.idNumber ?? null);
      if (!l.clientIdNumber && idNumber.success && idNumber.data) set.clientIdNumber = idNumber.data;
      const address = shape.clientAddress.safeParse(signer.address ?? null);
      if (!l.clientAddress && address.success && address.data) set.clientAddress = address.data;
      if (Object.keys(set).length) {
        const [updated] = await db.update(lead).set(set).where(eq(lead.id, l.id)).returning();
        if (updated) l = updated;
      }
    }
    if (!l) return out;
    if (c.leadId !== l.id) await db.update(contract).set({ leadId: l.id }).where(eq(contract.id, c.id));
    out.leadId = l.id;
    out.leadStatus = l.status;

    const deposit = fieldsIn(c.body).includes(F.deposit) ? parseMoney(eff[F.deposit]) : null;
    out.depositAgorot = deposit && deposit > 0 ? deposit : null;

    const day = l.eventDate ?? date;
    if (day) {
      const [booked] = await db
        .select({ id: availabilityEntry.id })
        .from(availabilityEntry)
        .where(and(eq(availabilityEntry.vendorId, v.id), eq(availabilityEntry.leadId, l.id), eq(availabilityEntry.status, 'booked'), eq(availabilityEntry.kind, 'event')))
        .limit(1);
      if (!booked) {
        const startTime = parseTimeHe(eff[F.start]);
        const start = minutesOf(startTime ?? DEFAULT_START);
        const endTime = parseTimeHe(eff[F.end]);
        let end = endTime ? minutesOf(endTime) : startTime ? start + 5 * 60 : minutesOf(DEFAULT_END);
        if (end <= start) end += 24 * 60;
        const title = (l.clientName ?? eff[F.clientName] ?? c.clientName) || cleanTitle(c.title);
        const [entry] = await db
          .insert(availabilityEntry)
          .values({
            vendorId: v.id,
            status: 'booked',
            kind: 'event',
            startsAt: israelTime(day, start),
            endsAt: israelTime(day, end),
            title: title.slice(0, 120),
            location: (eff[F.location] || l.location || null)?.slice(0, 200) ?? null,
            leadId: l.id,
            weddingId: l.weddingId,
            depositAgorot: out.depositAgorot,
            note: `חוזה: ${cleanTitle(c.title)}`.slice(0, 500),
          })
          .returning({ id: availabilityEntry.id });
        if (entry) {
          void syncCalendarEntry(v.id, entry.id, log);
          out.calendarAdded = true;
          out.calendarDate = day;
        }
      }
    }
  } catch (err) {
    log.error({ err, contractId: c.id }, 'contract → CRM / calendar update failed');
  }
  return out;
}

async function ownContract(vendorId: string, id: string) {
  if (!isUuid(id)) return null;
  const [r] = await db.select().from(contract).where(and(eq(contract.id, id), eq(contract.vendorId, vendorId)));
  return r ?? null;
}

async function ownTemplate(vendorId: string, id: string) {
  if (!isUuid(id)) return null;
  const [r] = await db.select().from(contractTemplate).where(and(eq(contractTemplate.id, id), eq(contractTemplate.vendorId, vendorId)));
  return r ?? null;
}

const templateDTO = (t: typeof contractTemplate.$inferSelect): ContractTemplateDTO => ({ id: t.id, name: t.name, body: t.body, updatedAt: t.updatedAt.toISOString() });

async function byToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const [r] = await db
    .select({ c: contract, v: vendor })
    .from(contract)
    .innerJoin(vendor, eq(vendor.id, contract.vendorId))
    .where(eq(contract.shareToken, token));
  return r ?? null;
}

function signerFieldsOf(body: string) {
  const present = new Set(fieldsIn(body));
  return SIGNER_FIELDS.filter((f) => present.has(f.label)).map((f) => ({ label: f.label, placeholder: f.placeholder, ltr: f.ltr }));
}

/** The text the client reads (sent: fixed values; signed: the signed text). */
function clientText(c: ContractRow) {
  return c.status === 'signed' && c.signedBody ? c.signedBody : publicText(c.body, c.fields ?? {});
}

/** ID numbers in a text shown by link: only the last 3 digits stay. */
function maskIds(text: string, c: ContractRow) {
  let out = text;
  for (const raw of [c.signerIdNumber, c.fields?.[F.idNumber]]) {
    const id = raw?.trim();
    if (id && id.replace(/\D/g, '').length >= 5) out = out.split(id).join(maskIdNumber(id));
  }
  return out;
}

async function aiGuard(reply: FastifyReply, vendorId: string) {
  if (!aiAvailable()) {
    await reply.status(503).send({ error: 'עוזר ה-AI לא זמין כרגע. אפשר לערוך את הטקסט ידנית.' });
    return false;
  }
  if (!takeAiQuota(vendorId)) {
    await reply.status(429).send({ error: 'הגעתם למספר הבקשות היומי לעוזר ה-AI. נסו שוב מחר.' });
    return false;
  }
  return true;
}

async function aiRun<T>(request: FastifyRequest, reply: FastifyReply, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AiError) return reply.status(422).send({ error: err.message });
    request.log.error({ err }, 'contract AI failed');
    return reply.status(502).send({ error: 'עוזר ה-AI לא הצליח לענות. נסו שוב בעוד רגע.' });
  }
}

export async function contractRoutes(app: FastifyInstance) {
  // ---------- templates ----------
  app.get('/api/vendors/me/contract-templates', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const rows = await db.select().from(contractTemplate).where(eq(contractTemplate.vendorId, ctx.vendor.id)).orderBy(desc(contractTemplate.updatedAt));
    return { items: rows.map(templateDTO), starters: STARTER_TEMPLATES, aiAvailable: aiAvailable() };
  });

  app.post('/api/vendors/me/contract-templates', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractTemplateInputSchema, request.body, reply);
    if (!b) return;
    const name = cleanTitle(b.name) || 'תבנית חדשה';
    const [t] = await db.insert(contractTemplate).values({ vendorId: ctx.vendor.id, name, body: sanitizeDocument(b.body) }).returning();
    return reply.status(201).send(templateDTO(t!));
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/contract-templates/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const t = await ownTemplate(ctx.vendor.id, request.params.id);
    return t ? templateDTO(t) : notFound(reply);
  });

  app.put<{ Params: { id: string } }>('/api/vendors/me/contract-templates/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractTemplateInputSchema, request.body, reply);
    if (!b) return;
    if (!(await ownTemplate(ctx.vendor.id, request.params.id))) return notFound(reply);
    const [t] = await db
      .update(contractTemplate)
      .set({ name: cleanTitle(b.name) || 'תבנית חדשה', body: sanitizeDocument(b.body), updatedAt: new Date() })
      .where(eq(contractTemplate.id, request.params.id))
      .returning();
    return templateDTO(t!);
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contract-templates/:id/duplicate', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const src = await ownTemplate(ctx.vendor.id, request.params.id);
    if (!src) return notFound(reply);
    const [t] = await db
      .insert(contractTemplate)
      .values({ vendorId: ctx.vendor.id, name: `${cleanTitle(src.name)} (עותק)`.slice(0, 120), body: src.body })
      .returning();
    return reply.status(201).send(templateDTO(t!));
  });

  app.delete<{ Params: { id: string } }>('/api/vendors/me/contract-templates/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!(await ownTemplate(ctx.vendor.id, request.params.id))) return notFound(reply);
    await db.delete(contractTemplate).where(eq(contractTemplate.id, request.params.id));
    return { ok: true };
  });

  // ---------- contracts ----------
  app.get<{ Querystring: { status?: string; q?: string; leadId?: string } }>('/api/vendors/me/contracts', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const { status, q, leadId } = request.query;
    const where: SQL[] = [eq(contract.vendorId, ctx.vendor.id)];
    if (status && (CONTRACT_STATUSES as readonly string[]).includes(status)) where.push(eq(contract.status, status as ContractStatus));
    if (leadId && isUuid(leadId)) where.push(eq(contract.leadId, leadId));
    if (q?.trim()) {
      const like = `%${q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push(or(ilike(contract.title, like), ilike(contract.clientName, like))!);
    }
    const rows = await db.select().from(contract).where(and(...where)).orderBy(desc(contract.updatedAt)).limit(300);
    return { items: rows.map(toListItem) };
  });

  /** New draft: from a template / starter / blank. A client is optional (it can be added later). */
  app.post('/api/vendors/me/contracts', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractCreateSchema, request.body, reply);
    if (!b) return;
    const filled = await fieldValues(ctx.vendor, b.leadId ?? null);
    if (!filled) return notFound(reply, 'הלקוח לא נמצא');
    let source: { name: string; body: string } | null = null;
    if (b.templateId) {
      const t = await ownTemplate(ctx.vendor.id, b.templateId);
      if (!t) return notFound(reply, 'התבנית לא נמצאה');
      source = t;
    } else if (typeof b.starter === 'number') source = STARTER_TEMPLATES[b.starter] ?? null;
    const typedName = b.clientName?.trim() ?? '';
    const fields: Record<string, string> = !b.leadId && typedName ? { [F.clientName]: cleanFieldValue(typedName) } : {};
    const title = cleanTitle(b.title ?? source?.name ?? '') || 'הסכם';
    const cols = clientColumns(effectiveFields(filled.values, fields), filled, typedName);
    const [c] = await db
      .insert(contract)
      .values({
        vendorId: ctx.vendor.id,
        leadId: b.leadId ?? null,
        weddingId: filled.client.weddingId,
        templateId: b.templateId ?? null,
        title,
        ...cols,
        body: source ? sanitizeDocument(source.body) : `# ${title}\n\n`,
        fields,
      })
      .returning();
    return reply.status(201).send(await contractDTO(c!, ctx.vendor, filled));
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/contracts/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    return c ? contractDTO(c, ctx.vendor) : notFound(reply);
  });

  /** Save a draft: title, text and field values; optionally the client details to the client card. */
  app.put<{ Params: { id: string } }>('/api/vendors/me/contracts/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractUpdateSchema, request.body, reply);
    if (!b) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'אפשר לערוך רק טיוטה. החזירו את החוזה לטיוטה קודם.');

    const fields = b.fields ? cleanFields(b.fields) : (c.fields ?? {});
    let filled = await fieldValues(ctx.vendor, c.leadId);
    let leadUpdated: string[] = [];
    if (b.syncLead && b.fields && filled?.lead) {
      leadUpdated = await syncLeadFromFields(filled.lead, fields);
      if (leadUpdated.length) filled = await fieldValues(ctx.vendor, c.leadId);
    }
    const [u] = await db
      .update(contract)
      .set({
        ...(b.title ? { title: cleanTitle(b.title) || c.title } : {}),
        ...(b.body != null ? { body: sanitizeDocument(b.body) } : {}),
        ...(b.fields ? { fields } : {}),
        ...clientColumns(effectiveFields(filled?.values ?? {}, fields), filled, c.clientName),
        updatedAt: new Date(),
      })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'draft')))
      .returning();
    if (!u) return conflict(reply, 'החוזה כבר לא טיוטה.');
    const result: ContractSaveResult = { ...(await contractDTO(u, ctx.vendor, filled)), leadUpdated };
    return result;
  });

  /** Use the client card values again: drop the vendor's own values for fields the card fills. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/refill', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'אפשר למלא מחדש רק טיוטה.');
    const filled = await fieldValues(ctx.vendor, c.leadId);
    if (!filled) return notFound(reply);
    const fields = Object.fromEntries(Object.entries(c.fields ?? {}).filter(([k]) => !filled.values[k]));
    const [u] = await db
      .update(contract)
      .set({ fields, ...clientColumns(effectiveFields(filled.values, fields), filled, c.clientName), updatedAt: new Date() })
      .where(eq(contract.id, c.id))
      .returning();
    return contractDTO(u!, ctx.vendor, filled);
  });

  /**
   * Send for signature. Empty fields block only when the vendor did not confirm (`allowBlanks`);
   * they then print as fill-in lines. The field values are fixed, the client is booked in the CRM
   * and the event goes in the calendar.
   */
  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/send', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractSendSchema, request.body ?? {}, reply);
    if (!b) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'החוזה כבר נשלח.');
    if (!parseDocument(c.body).some((x) => x.kind === 'p')) return badRequest(reply, 'החוזה ריק. כתבו לפחות סעיף אחד.', 'body');

    const filled = await fieldValues(ctx.vendor, c.leadId);
    const own = c.fields ?? {};
    const eff = effectiveFields(filled?.values ?? {}, own);
    const missing = missingFields(c.body, eff);
    if (missing.length && !b.allowBlanks) {
      return reply.status(400).send({ error: `שים לב, חסר מידע בשדות הבאים: ${missing.join(', ')}`, field: 'fields', missing });
    }
    // Fix the values as sent (the vendor's own values, then the card values for fields in the text).
    const fixed: Record<string, string> = { ...own };
    for (const label of fieldsIn(c.body)) if (!(label in own) && eff[label]) fixed[label] = eff[label]!;

    const vendorSignature = b.vendorSignature === undefined ? (ctx.vendor.signature ?? null) : b.vendorSignature;
    if (b.saveSignature && b.vendorSignature) await db.update(vendor).set({ signature: b.vendorSignature }).where(eq(vendor.id, ctx.vendor.id));

    const token = newToken();
    const now = new Date();
    const [sent] = await db
      .update(contract)
      .set({
        status: 'sent',
        shareToken: token,
        sentAt: now,
        viewedAt: null,
        vendorSignature,
        fields: fixed,
        title: cleanTitle(c.title) || 'הסכם',
        ...clientColumns(eff, filled, c.clientName),
        updatedAt: now,
      })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'draft')))
      .returning();
    if (!sent) return conflict(reply, 'החוזה כבר נשלח.');

    const automation = await bookFromContract(ctx.vendor, sent, eff, request.log);
    const [u] = await db.select().from(contract).where(eq(contract.id, sent.id));

    // A couple in SOON gets it in the chat (the thread is opened if needed).
    let postedToChat = false;
    if (u!.weddingId) {
      const [w] = await db.select().from(wedding).where(eq(wedding.id, u!.weddingId));
      if (w) {
        const convId = await openThread(ctx.vendor, w, { eventDate: u!.eventDate });
        await postMessage(convId, ctx.user.id, `שלחתי לכם חוזה לחתימה: ${u!.title}`, 'vendor', u!.id);
        postedToChat = true;
      }
    }
    const result: ContractSendResult = { contract: await contractDTO(u!, ctx.vendor), postedToChat, automation };
    return result;
  });

  /** Take a sent (unsigned) contract back to draft; the old link stops working. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/unsend', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    const filled = await fieldValues(ctx.vendor, c.leadId);
    const [u] = await db
      .update(contract)
      .set({ status: 'draft', shareToken: null, sentAt: null, viewedAt: null, fields: unbake(c.fields ?? {}, filled?.values ?? {}), updatedAt: new Date() })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'sent')))
      .returning();
    return u ? contractDTO(u, ctx.vendor, filled) : conflict(reply, 'אפשר להחזיר לטיוטה רק חוזה שנשלח ועוד לא נחתם.');
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/cancel', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status === 'cancelled') return contractDTO(c, ctx.vendor);
    const [u] = await db.update(contract).set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() }).where(eq(contract.id, c.id)).returning();
    return contractDTO(u!, ctx.vendor);
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/duplicate', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    const filled = await fieldValues(ctx.vendor, c.leadId);
    const [u] = await db
      .insert(contract)
      .values({
        vendorId: c.vendorId,
        leadId: c.leadId,
        weddingId: c.weddingId,
        templateId: c.templateId,
        title: cleanTitle(c.title) || 'הסכם',
        clientName: c.clientName,
        clientPhone: c.clientPhone,
        clientEmail: c.clientEmail,
        eventDate: c.eventDate,
        body: c.body,
        fields: unbake(c.fields ?? {}, filled?.values ?? {}),
      })
      .returning();
    return reply.status(201).send(await contractDTO(u!, ctx.vendor, filled));
  });

  app.delete<{ Params: { id: string } }>('/api/vendors/me/contracts/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.signedAt) return conflict(reply, 'חוזה חתום נשמר כרשומה ואי אפשר למחוק אותו. אפשר לבטל אותו.');
    if (c.status === 'sent') return conflict(reply, 'החזירו את החוזה לטיוטה או בטלו אותו לפני מחיקה.');
    await db.delete(contract).where(eq(contract.id, c.id));
    return { ok: true };
  });

  app.put('/api/vendors/me/signature', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractSendSchema.pick({ vendorSignature: true }), request.body, reply);
    if (!b) return;
    await db.update(vendor).set({ signature: b.vendorSignature ?? null }).where(eq(vendor.id, ctx.vendor.id));
    return { signature: b.vendorSignature ?? null };
  });

  app.get('/api/vendors/me/signature', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    return { signature: ctx.vendor.signature ?? null };
  });

  // ---------- AI ----------
  app.post('/api/vendors/me/contracts/ai/edit', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(aiEditSchema, request.body, reply);
    if (!b || !(await aiGuard(reply, ctx.vendor.id))) return;
    return aiRun(request, reply, () => aiEdit(b.body, b.instruction));
  });

  app.post('/api/vendors/me/contracts/ai/draft', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(aiDraftSchema, request.body, reply);
    if (!b || !(await aiGuard(reply, ctx.vendor.id))) return;
    return aiRun(request, reply, () => aiDraft(b.description, categoryLabel(ctx.vendor.categorySlug)));
  });

  app.post('/api/vendors/me/contracts/ai/import', { bodyLimit: 12 * 1024 * 1024 }, async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(aiImportSchema, request.body, reply);
    if (!b || !(await aiGuard(reply, ctx.vendor.id))) return;
    return aiRun(request, reply, () => aiImport(b, categoryLabel(ctx.vendor.categorySlug)));
  });

  // ---------- couple ----------
  app.get('/api/weddings/me/contracts', async (request, reply) => {
    const ctx = await requireWedding(request, reply);
    if (!ctx) return;
    const rows = await db
      .select({ c: contract, v: vendor })
      .from(contract)
      .innerJoin(vendor, eq(vendor.id, contract.vendorId))
      .where(and(eq(contract.weddingId, ctx.wedding.id), isNotNull(contract.shareToken), inArray(contract.status, ['sent', 'signed', 'cancelled'])))
      .orderBy(desc(contract.updatedAt));
    const items: CoupleContractItem[] = rows.map(({ c, v }) => ({
      token: c.shareToken!,
      title: cleanTitle(c.title),
      status: c.status,
      vendorName: v.businessName,
      vendorLogoUrl: v.logoUrl,
      sentAt: iso(c.sentAt),
      signedAt: iso(c.signedAt),
    }));
    return { items };
  });

  // ---------- by link ----------
  /** The client's view. Anyone holding the link sees it, so ID numbers are masked and no IP is shown. */
  app.get<{ Params: { token: string } }>('/api/contracts/:token', async (request, reply) => {
    const r = await byToken(request.params.token);
    if (!r) return notFound(reply, 'החוזה לא נמצא או שהקישור כבר לא פעיל');
    const { c, v } = r;
    const viewer = await getUser(request);
    const isVendor = viewer?.id === v.ownerUserId;
    if (!isVendor && c.status === 'sent' && !c.viewedAt) {
      await db.update(contract).set({ viewedAt: new Date() }).where(eq(contract.id, c.id));
    }
    const text = clientText(c);
    const signed = c.status === 'signed' && c.signedBody;
    const dto: PublicContractDTO = {
      title: cleanTitle(c.title),
      status: c.status,
      body: maskIds(text, c),
      clientName: c.clientName,
      vendor: { businessName: v.businessName, logoUrl: v.logoUrl, slug: v.slug, phone: v.phone },
      vendorSignature: c.vendorSignature ?? null,
      signerFields: signed || c.status !== 'sent' ? [] : signerFieldsOf(text),
      sentAt: iso(c.sentAt),
      signer:
        c.signedAt && c.signerSignature
          ? {
              name: c.signerName ?? '',
              idNumber: c.signerIdNumber ? maskIdNumber(c.signerIdNumber) : null,
              signature: c.signerSignature,
              signedAt: c.signedAt.toISOString(),
              hash: c.signedHash ?? '',
            }
          : null,
      isVendor,
    };
    return dto;
  });

  app.post<{ Params: { token: string } }>('/api/contracts/:token/sign', async (request, reply) => {
    const b = await parseBody(contractSignSchema, request.body, reply);
    if (!b) return;
    const r = await byToken(request.params.token);
    if (!r) return notFound(reply, 'החוזה לא נמצא או שהקישור כבר לא פעיל');
    const { c, v } = r;
    if (c.status === 'signed') return conflict(reply, 'החוזה כבר נחתם.');
    if (c.status !== 'sent') return conflict(reply, 'החוזה לא זמין לחתימה.');
    const viewer = await getUser(request);
    if (viewer?.id === v.ownerUserId) return conflict(reply, 'הספק לא יכול לחתום בשם הלקוח.');

    const fixed = c.fields ?? {};
    const filledBody = fillFields(c.body, fixed);
    const values: Record<string, string> = {};
    for (const f of signerFieldsOf(filledBody)) {
      const val = cleanFieldValue(b.fields[f.label] ?? '');
      if (!val) return badRequest(reply, `נא למלא: ${f.label}`, f.label);
      if (f.label === F.idNumber && !isValidIsraeliId(val)) return badRequest(reply, 'מספר תעודת הזהות לא תקין', f.label);
      values[f.label] = val;
    }
    // Vendor fields left empty become fill-in lines in the signed text.
    const signedBody = blankOut(fillFields(filledBody, values));
    const idNumber = (values[F.idNumber] ?? fixed[F.idNumber] ?? '').replace(/\D/g, '') || null;
    const now = new Date();
    const coupleUser = viewer && c.weddingId && (await isWeddingMember(c.weddingId, viewer.id)) ? viewer : null;

    const [u] = await db
      .update(contract)
      .set({
        status: 'signed',
        signedAt: now,
        signerName: b.name,
        signerIdNumber: idNumber,
        signerUserId: viewer?.id ?? null,
        signerIp: request.ip ?? null,
        signerUserAgent: (request.headers['user-agent'] ?? '').slice(0, 300) || null,
        signerSignature: b.signature,
        signedBody,
        signedHash: sha256(signedBody),
        updatedAt: now,
      })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'sent')))
      .returning();
    if (!u) return conflict(reply, 'החוזה כבר נחתם.');

    // The deal is closed: the client is booked and the event is in the calendar.
    await bookFromContract(v, u, fixed, request.log, { name: b.name, idNumber: values[F.idNumber] ?? null, address: values[F.address] ?? null });

    if (coupleUser && u.weddingId) {
      const [w] = await db.select().from(wedding).where(eq(wedding.id, u.weddingId));
      if (w) {
        const convId = await openThread(v, w, { eventDate: u.eventDate });
        await postMessage(convId, coupleUser.id, `חתמנו על החוזה: ${cleanTitle(u.title)}`, 'couple', u.id);
      }
    }
    return { ok: true, signedAt: now.toISOString(), hash: u.signedHash };
  });

  /** Print view (save as PDF from the browser). By link (masked), or a vendor's own contract by id (full record). */
  app.get<{ Params: { token: string } }>('/api/contracts/:token/print', async (request, reply) => {
    const r = await byToken(request.params.token);
    if (!r) return reply.status(404).type('text/html; charset=utf-8').send('<p dir="rtl">החוזה לא נמצא</p>');
    const html = printHtml(r.c, r.v, maskIds(clientText(r.c), r.c), { publicView: true });
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html);
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/print', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    let text = clientText(c);
    if (c.status === 'draft') {
      const filled = await fieldValues(ctx.vendor, c.leadId);
      text = publicText(c.body, effectiveFields(filled?.values ?? {}, c.fields ?? {}));
    }
    return reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(printHtml(c, ctx.vendor, text, { publicView: false }));
  });
}

// ---------- print view ----------
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

function signatureSvg(s: Signature | null) {
  if (!s) return '<div class="sig-empty"></div>';
  return `<svg class="sig" viewBox="0 0 ${s.width} ${s.height}" xmlns="http://www.w3.org/2000/svg">${s.paths
    .map((d) => `<path d="${esc(d)}" fill="none" stroke="#1d1410" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join('')}</svg>`;
}

function bodyHtml(text: string) {
  const inline = (t: string) =>
    esc(t)
      .replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_m, l: string) => `<span class="blank">${l}</span>`)
      .replace(/_{4,}/g, '<span class="fill"></span>')
      .replace(/\n/g, '<br/>');
  return parseDocument(text)
    .map((b) => (b.kind === 'h1' ? `<h1>${inline(b.text)}</h1>` : b.kind === 'h2' ? `<h2>${inline(b.text)}</h2>` : `<p>${inline(b.text)}</p>`))
    .join('\n');
}

function fmtTime(d: Date | null) {
  return d ? d.toLocaleString('he-IL', { timeZone: APP_TIME_ZONE, dateStyle: 'short', timeStyle: 'short' }) : '';
}

/**
 * The printable contract. `publicView` (by link): the ID number is masked and the IP / device are
 * left out. The vendor's own print keeps the full record.
 */
function printHtml(c: ContractRow, v: VendorRow, text: string, { publicView }: { publicView: boolean }) {
  const title = cleanTitle(c.title) || 'הסכם';
  const status = CONTRACT_STATUS_LABELS[c.status];
  const id = c.signerIdNumber ? (publicView ? maskIdNumber(c.signerIdNumber) : c.signerIdNumber) : null;
  const signedLine = c.signedAt
    ? [
        `נחתם: ${fmtTime(c.signedAt)}`,
        c.signerName ? esc(c.signerName) : null,
        id ? `ת.ז. <span dir="ltr">${esc(id)}</span>` : null,
        !publicView && c.signerIp ? `IP <span dir="ltr">${esc(c.signerIp)}</span>` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;
  const trail = [
    c.sentAt ? `נשלח ללקוח: ${fmtTime(c.sentAt)}` : null,
    c.viewedAt ? `נפתח על ידי הלקוח: ${fmtTime(c.viewedAt)}` : null,
    signedLine,
    !publicView && c.signedAt && c.signerUserAgent ? `מכשיר: <span dir="ltr">${esc(c.signerUserAgent)}</span>` : null,
    c.signedHash ? `מזהה מסמך (SHA-256): <span dir="ltr">${c.signedHash}</span>` : null,
    c.cancelledAt ? `בוטל: ${fmtTime(c.cancelledAt)}` : null,
  ].filter(Boolean);
  const footer = c.signedAt ? 'נוצר ונחתם דיגיטלית באמצעות SOON.' : 'נוצר באמצעות SOON.';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta name="robots" content="noindex"/>
<title>${esc(title)}${c.clientName ? ` · ${esc(c.clientName)}` : ''}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link href="https://fonts.googleapis.com/css2?family=Frank+Ruhl+Libre:wght@500;700&family=Heebo:wght@400;500&display=swap" rel="stylesheet"/>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f4efe9; color: #1d1410; font: 15px/1.75 Heebo, Arial, sans-serif; }
  .page { max-width: 820px; margin: 24px auto; background: #fff; padding: 56px 64px; box-shadow: 0 6px 30px rgba(36,18,15,.08); }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 1px solid #1d1410; padding-bottom: 14px; margin-bottom: 28px; }
  .biz { font: 700 20px 'Frank Ruhl Libre', serif; } .logo { height: 44px; width: 44px; object-fit: cover; border-radius: 50%; }
  .status { font-size: 12px; letter-spacing: .04em; padding: 4px 10px; border-radius: 99px; background: #efe7dc; }
  .status.signed { background: #e3efe5; color: #2f6b3c; } .status.cancelled { background: #f6e1e1; color: #8c2b2b; }
  h1 { font: 700 26px/1.3 'Frank Ruhl Libre', serif; text-align: center; margin: 0 0 22px; }
  h2 { font: 700 17px/1.4 'Frank Ruhl Libre', serif; margin: 22px 0 6px; }
  p { margin: 0 0 10px; white-space: normal; }
  .blank { background: #fff3cd; border-bottom: 1px dashed #b8860b; padding: 0 4px; color: #7a5a22; }
  .fill { display: inline-block; min-width: 110px; border-bottom: 1px solid #1d1410; height: 1.1em; vertical-align: baseline; }
  .sigs { display: flex; gap: 40px; margin-top: 40px; page-break-inside: avoid; }
  .sigbox { flex: 1; } .sig, .sig-empty { display: block; width: 100%; height: 90px; border-bottom: 1px solid #1d1410; }
  .siglabel { font-size: 13px; color: #6b5d55; margin-top: 6px; }
  .trail { margin-top: 36px; padding-top: 12px; border-top: 1px solid #e5ddd3; font-size: 11.5px; color: #6b5d55; line-height: 1.7; page-break-inside: avoid; overflow-wrap: anywhere; }
  .bar { position: sticky; top: 0; display: flex; justify-content: center; gap: 10px; padding: 12px; background: rgba(244,239,233,.92); backdrop-filter: blur(6px); }
  .bar button { font: 500 14px Heebo, sans-serif; border: 0; border-radius: 99px; padding: 10px 22px; background: #6e1e3a; color: #fff; cursor: pointer; }
  @media print { body { background: #fff; } .page { box-shadow: none; margin: 0; padding: 0; max-width: none; } .bar { display: none; } }
  @media (max-width: 640px) { .page { padding: 28px 20px; margin: 0; } .sigs { flex-direction: column; gap: 24px; } }
</style></head>
<body>
<div class="bar"><button onclick="window.print()">שמירה כ-PDF / הדפסה</button></div>
<div class="page">
  <div class="top">
    <div style="display:flex;align-items:center;gap:12px">${v.logoUrl ? `<img class="logo" src="${esc(v.logoUrl)}" alt=""/>` : ''}<span class="biz">${esc(v.businessName)}</span></div>
    <span class="status ${c.status}">${status}</span>
  </div>
  ${bodyHtml(text)}
  <div class="sigs">
    <div class="sigbox">${signatureSvg(c.vendorSignature ?? null)}<div class="siglabel">חתימת נותן השירות · ${esc(v.businessName)}</div></div>
    <div class="sigbox">${signatureSvg(c.signerSignature ?? null)}<div class="siglabel">חתימת הלקוח${c.signerName ? ` · ${esc(c.signerName)}` : ''}</div></div>
  </div>
  <div class="trail">${trail.join('<br/>')}${trail.length ? '<br/>' : ''}${footer}</div>
</div>
</body></html>`;
}
