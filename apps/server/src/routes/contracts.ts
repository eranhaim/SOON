/**
 * Contracts (spec §12).
 *  - Vendor: templates, contracts per client (filled from the client card), send for signature
 *    (a card in the couple's chat + a link for clients outside the app), cancel, duplicate,
 *    AI edits / drafts / import, a saved signature.
 *  - Couple: the contracts their vendors sent them.
 *  - Anyone with the link: read and sign (/sign/<token> in the app), print / save as PDF.
 * A contract is edited only as a draft. Signing stores the final text, its SHA-256, the drawn
 * signature, name, ID number, time and IP.
 */
import { createHash, randomBytes } from 'node:crypto';

import { and, asc, desc, eq, ilike, inArray, isNotNull, or, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  aiDraftSchema,
  aiEditSchema,
  aiImportSchema,
  categoryLabel,
  CONTRACT_STATUS_LABELS,
  CONTRACT_STATUSES,
  contractCreateSchema,
  contractSendSchema,
  contractSignSchema,
  contractTemplateInputSchema,
  contractUpdateSchema,
  fieldsIn,
  fillFields,
  formatAgorot,
  isValidIsraeliId,
  LEGAL_DISCLAIMER,
  openBlanks,
  parseDocument,
  SIGNER_FIELDS,
  STARTER_TEMPLATES,
  todayIso,
  type ContractDTO,
  type ContractListItem,
  type ContractStatus,
  type ContractTemplateDTO,
  type CoupleContractItem,
  type PublicContractDTO,
  type Signature,
} from '@soon/shared';

import { db } from '../db';
import { availabilityEntry, contract, contractTemplate, lead, leadPayment, vendor, vendorPackage, wedding } from '../db/schema';
import { badRequest, conflict, isUuid, notFound } from '../http';
import { aiAvailable, aiDraft, AiError, aiEdit, aiImport, takeAiQuota } from '../services/contract-ai';
import { getUser, parseBody, requireOwnVendor, requireWedding } from '../session';
import { openThread, postMessage } from './conversations';
import { isWeddingMember } from './wedding-site';

type ContractRow = typeof contract.$inferSelect;
type VendorRow = typeof vendor.$inferSelect;

const iso = (d: Date | null) => d?.toISOString() ?? null;
const newToken = () => randomBytes(18).toString('base64url');
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** 2027-03-12 → 12.3.2027 */
const dateHe = (d: string | null) => (d ? d.split('-').reverse().map((p, i) => (i < 2 ? String(Number(p)) : p)).join('.') : null);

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

function toDTO(r: ContractRow): ContractDTO {
  return {
    ...toListItem(r),
    body: r.status === 'signed' && r.signedBody ? r.signedBody : r.body,
    templateId: r.templateId,
    weddingId: r.weddingId,
    clientPhone: r.clientPhone,
    clientEmail: r.clientEmail,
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

/** Values for {{fields}} from the client card, the business and today. */
async function fieldValues(v: VendorRow, leadId: string | null) {
  const values: Record<string, string | null> = {
    'שם העסק': v.businessName,
    'שם נותן השירות': v.contactFirstName ?? v.businessName,
    'ח.פ. / ע.מ.': v.taxId,
    'כתובת העסק': v.businessAddress,
    'טלפון העסק': v.phone,
    'תאריך היום': dateHe(todayIso()),
  };
  const client = { name: null as string | null, phone: null as string | null, email: null as string | null, eventDate: null as string | null, weddingId: null as string | null };
  if (!leadId) return { values, client };

  const [row] = await db
    .select({ lead, w: wedding, pkgName: vendorPackage.name, pkgPrice: vendorPackage.priceAgorot })
    .from(lead)
    .leftJoin(wedding, eq(wedding.id, lead.weddingId))
    .leftJoin(vendorPackage, eq(vendorPackage.id, lead.packageId))
    .where(and(eq(lead.id, leadId), eq(lead.vendorId, v.id)));
  if (!row) return null;
  const l = row.lead;
  const name = l.clientName ?? (row.w ? `${row.w.partner1Name} ו${row.w.partner2Name}` : null);
  const eventDate = l.eventDate ?? row.w?.weddingDate ?? null;

  const [deposits, payments] = await Promise.all([
    db
      .select({ d: availabilityEntry.depositAgorot })
      .from(availabilityEntry)
      .where(and(eq(availabilityEntry.leadId, l.id), isNotNull(availabilityEntry.depositAgorot)))
      .orderBy(asc(availabilityEntry.startsAt))
      .limit(1),
    db.select({ title: leadPayment.title, amount: leadPayment.amountAgorot }).from(leadPayment).where(eq(leadPayment.leadId, l.id)).orderBy(asc(leadPayment.createdAt)),
  ]);
  const total = l.quotedPriceAgorot ?? row.pkgPrice ?? null;
  const deposit = deposits[0]?.d ?? payments.find((p) => p.title.includes('מקדמה'))?.amount ?? null;

  Object.assign(values, {
    'שם הלקוח': name,
    'טלפון הלקוח': l.clientPhone,
    'אימייל הלקוח': l.clientEmail,
    'תאריך האירוע': dateHe(eventDate),
    'מקום האירוע': l.location ?? row.w?.venueName ?? null,
    'מספר מוזמנים': l.guestCount ? String(l.guestCount) : null,
    'החבילה': row.pkgName,
    'המחיר הכולל': total != null ? formatAgorot(total) : null,
    'מקדמה': deposit != null ? formatAgorot(deposit) : null,
    'יתרה לתשלום': total != null && deposit != null ? formatAgorot(Math.max(total - deposit, 0)) : null,
  });
  Object.assign(client, { name, phone: l.clientPhone, email: l.clientEmail, eventDate, weddingId: l.weddingId });
  return { values, client };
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
    const [t] = await db.insert(contractTemplate).values({ vendorId: ctx.vendor.id, name: b.name, body: b.body }).returning();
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
      .set({ name: b.name, body: b.body, updatedAt: new Date() })
      .where(eq(contractTemplate.id, request.params.id))
      .returning();
    return templateDTO(t!);
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contract-templates/:id/duplicate', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const src = await ownTemplate(ctx.vendor.id, request.params.id);
    if (!src) return notFound(reply);
    const [t] = await db.insert(contractTemplate).values({ vendorId: ctx.vendor.id, name: `${src.name} (עותק)`, body: src.body }).returning();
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

  /** New draft: from a template / starter / blank, filled from the client card. */
  app.post('/api/vendors/me/contracts', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractCreateSchema, request.body, reply);
    if (!b) return;
    const filled = await fieldValues(ctx.vendor, b.leadId ?? null);
    if (!filled) return notFound(reply, 'Client not found');
    let source: { name: string; body: string } | null = null;
    if (b.templateId) {
      const t = await ownTemplate(ctx.vendor.id, b.templateId);
      if (!t) return notFound(reply, 'Template not found');
      source = t;
    } else if (typeof b.starter === 'number') source = STARTER_TEMPLATES[b.starter] ?? null;
    const clientName = filled.client.name ?? b.clientName;
    if (!clientName) return badRequest(reply, 'Client name required', 'clientName');
    const [c] = await db
      .insert(contract)
      .values({
        vendorId: ctx.vendor.id,
        leadId: b.leadId ?? null,
        weddingId: filled.client.weddingId,
        templateId: b.templateId ?? null,
        title: b.title ?? source?.name ?? 'הסכם',
        clientName,
        clientPhone: filled.client.phone,
        clientEmail: filled.client.email,
        eventDate: filled.client.eventDate,
        body: fillFields(source?.body ?? `# ${b.title ?? 'הסכם'}\n\n`, { ...filled.values, 'שם הלקוח': clientName }),
      })
      .returning();
    return reply.status(201).send(toDTO(c!));
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/contracts/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    return c ? toDTO(c) : notFound(reply);
  });

  app.put<{ Params: { id: string } }>('/api/vendors/me/contracts/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractUpdateSchema, request.body, reply);
    if (!b) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'אפשר לערוך רק טיוטה. החזירו את החוזה לטיוטה קודם.');
    const [u] = await db
      .update(contract)
      .set({ ...(b.title ? { title: b.title } : {}), ...(b.body != null ? { body: b.body } : {}), updatedAt: new Date() })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'draft')))
      .returning();
    return u ? toDTO(u) : conflict(reply, 'החוזה כבר לא טיוטה.');
  });

  /** Fill the {{fields}} again from the current client card (after the client details changed). */
  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/refill', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'אפשר למלא מחדש רק טיוטה.');
    const filled = await fieldValues(ctx.vendor, c.leadId);
    if (!filled) return notFound(reply);
    const [u] = await db
      .update(contract)
      .set({ body: fillFields(c.body, { ...filled.values, 'שם הלקוח': filled.client.name ?? c.clientName }), updatedAt: new Date() })
      .where(eq(contract.id, c.id))
      .returning();
    return toDTO(u!);
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/send', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(contractSendSchema, request.body ?? {}, reply);
    if (!b) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status !== 'draft') return conflict(reply, 'החוזה כבר נשלח.');
    const blanks = openBlanks(c.body);
    if (blanks.length) return badRequest(reply, `יש למלא קודם: ${blanks.join(', ')}`, 'body');
    if (!parseDocument(c.body).some((x) => x.kind === 'p')) return badRequest(reply, 'החוזה ריק', 'body');

    const vendorSignature = b.vendorSignature === undefined ? (ctx.vendor.signature ?? null) : b.vendorSignature;
    if (b.saveSignature && b.vendorSignature) await db.update(vendor).set({ signature: b.vendorSignature }).where(eq(vendor.id, ctx.vendor.id));

    const token = newToken();
    const now = new Date();
    const [u] = await db
      .update(contract)
      .set({ status: 'sent', shareToken: token, sentAt: now, viewedAt: null, vendorSignature, updatedAt: now })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'draft')))
      .returning();
    if (!u) return conflict(reply, 'החוזה כבר נשלח.');

    // A couple in SOON gets it in the chat (the thread is opened if needed).
    let postedToChat = false;
    if (u.weddingId) {
      const [w] = await db.select().from(wedding).where(eq(wedding.id, u.weddingId));
      if (w) {
        const convId = await openThread(ctx.vendor, w, { eventDate: u.eventDate });
        await postMessage(convId, ctx.user.id, `שלחתי לכם חוזה לחתימה: ${u.title}`, 'vendor', u.id);
        postedToChat = true;
      }
    }
    return { contract: toDTO(u), postedToChat };
  });

  /** Take a sent (unsigned) contract back to draft; the old link stops working. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/unsend', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    const [u] = await db
      .update(contract)
      .set({ status: 'draft', shareToken: null, sentAt: null, viewedAt: null, updatedAt: new Date() })
      .where(and(eq(contract.id, c.id), eq(contract.status, 'sent')))
      .returning();
    return u ? toDTO(u) : conflict(reply, 'אפשר להחזיר לטיוטה רק חוזה שנשלח ועוד לא נחתם.');
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/cancel', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    if (c.status === 'cancelled') return toDTO(c);
    const [u] = await db.update(contract).set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() }).where(eq(contract.id, c.id)).returning();
    return toDTO(u!);
  });

  app.post<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/duplicate', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    const [u] = await db
      .insert(contract)
      .values({
        vendorId: c.vendorId,
        leadId: c.leadId,
        weddingId: c.weddingId,
        templateId: c.templateId,
        title: c.title,
        clientName: c.clientName,
        clientPhone: c.clientPhone,
        clientEmail: c.clientEmail,
        eventDate: c.eventDate,
        body: c.body,
      })
      .returning();
    return reply.status(201).send(toDTO(u!));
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
      title: c.title,
      status: c.status,
      vendorName: v.businessName,
      vendorLogoUrl: v.logoUrl,
      sentAt: iso(c.sentAt),
      signedAt: iso(c.signedAt),
    }));
    return { items };
  });

  // ---------- by link ----------
  app.get<{ Params: { token: string } }>('/api/contracts/:token', async (request, reply) => {
    const r = await byToken(request.params.token);
    if (!r) return notFound(reply, 'החוזה לא נמצא או שהקישור כבר לא פעיל');
    const { c, v } = r;
    const user = await getUser(request);
    const isVendor = user?.id === v.ownerUserId;
    if (!isVendor && c.status === 'sent' && !c.viewedAt) {
      await db.update(contract).set({ viewedAt: new Date() }).where(eq(contract.id, c.id));
    }
    const signed = c.status === 'signed' && c.signedBody;
    const dto: PublicContractDTO = {
      title: c.title,
      status: c.status,
      body: signed ? c.signedBody! : c.body,
      clientName: c.clientName,
      vendor: { businessName: v.businessName, logoUrl: v.logoUrl, slug: v.slug, phone: v.phone },
      vendorSignature: c.vendorSignature ?? null,
      signerFields: signed ? [] : signerFieldsOf(c.body),
      sentAt: iso(c.sentAt),
      signer:
        c.signedAt && c.signerSignature
          ? { name: c.signerName ?? '', idNumber: c.signerIdNumber, signature: c.signerSignature, signedAt: c.signedAt.toISOString(), hash: c.signedHash ?? '' }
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
    const user = await getUser(request);
    if (user?.id === v.ownerUserId) return conflict(reply, 'הספק לא יכול לחתום בשם הלקוח.');

    const values: Record<string, string> = {};
    for (const f of signerFieldsOf(c.body)) {
      const val = b.fields[f.label]?.trim();
      if (!val) return badRequest(reply, `נא למלא: ${f.label}`, f.label);
      if (f.label === 'ת.ז. הלקוח' && !isValidIsraeliId(val)) return badRequest(reply, 'מספר תעודת הזהות לא תקין', f.label);
      values[f.label] = val;
    }
    const signedBody = fillFields(c.body, values);
    const idNumber = values['ת.ז. הלקוח'] ?? null;
    const now = new Date();
    const coupleUser = user && c.weddingId && (await isWeddingMember(c.weddingId, user.id)) ? user : null;

    const [u] = await db
      .update(contract)
      .set({
        status: 'signed',
        signedAt: now,
        signerName: b.name,
        signerIdNumber: idNumber,
        signerUserId: user?.id ?? null,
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

    if (coupleUser && u.weddingId) {
      const [w] = await db.select().from(wedding).where(eq(wedding.id, u.weddingId));
      if (w) {
        const convId = await openThread(v, w, { eventDate: u.eventDate });
        await postMessage(convId, coupleUser.id, `חתמנו על החוזה: ${u.title}`, 'couple', u.id);
      }
    }
    return { ok: true, signedAt: now.toISOString(), hash: u.signedHash };
  });

  /** Print view (save as PDF from the browser). By link, or a vendor's own contract by id. */
  app.get<{ Params: { token: string } }>('/api/contracts/:token/print', async (request, reply) => {
    const r = await byToken(request.params.token);
    if (!r) return reply.status(404).type('text/html; charset=utf-8').send('<p dir="rtl">החוזה לא נמצא</p>');
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(printHtml(r.c, r.v));
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/contracts/:id/print', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const c = await ownContract(ctx.vendor.id, request.params.id);
    if (!c) return notFound(reply);
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(printHtml(c, ctx.vendor));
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
      .replace(/\n/g, '<br/>');
  return parseDocument(text)
    .map((b) => (b.kind === 'h1' ? `<h1>${inline(b.text)}</h1>` : b.kind === 'h2' ? `<h2>${inline(b.text)}</h2>` : `<p>${inline(b.text)}</p>`))
    .join('\n');
}

function fmtTime(d: Date | null) {
  return d ? d.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' }) : '';
}

function printHtml(c: ContractRow, v: VendorRow) {
  const signed = c.status === 'signed' && c.signedBody;
  const text = signed ? c.signedBody! : c.body;
  const status = CONTRACT_STATUS_LABELS[c.status];
  const trail = [
    c.sentAt ? `נשלח ללקוח: ${fmtTime(c.sentAt)}` : null,
    c.viewedAt ? `נפתח על ידי הלקוח: ${fmtTime(c.viewedAt)}` : null,
    c.signedAt ? `נחתם: ${fmtTime(c.signedAt)} · ${esc(c.signerName ?? '')}${c.signerIdNumber ? ` · ת.ז. ${esc(c.signerIdNumber)}` : ''}${c.signerIp ? ` · IP ${esc(c.signerIp)}` : ''}` : null,
    c.signedHash ? `מזהה מסמך (SHA-256): <span dir="ltr">${c.signedHash}</span>` : null,
    c.cancelledAt ? `בוטל: ${fmtTime(c.cancelledAt)}` : null,
  ].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(c.title)} · ${esc(c.clientName)}</title>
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
  .sigs { display: flex; gap: 40px; margin-top: 40px; page-break-inside: avoid; }
  .sigbox { flex: 1; } .sig, .sig-empty { display: block; width: 100%; height: 90px; border-bottom: 1px solid #1d1410; }
  .siglabel { font-size: 13px; color: #6b5d55; margin-top: 6px; }
  .trail { margin-top: 36px; padding-top: 12px; border-top: 1px solid #e5ddd3; font-size: 11.5px; color: #6b5d55; line-height: 1.7; page-break-inside: avoid; }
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
  <div class="trail">${trail.join('<br/>')}${trail.length ? '<br/>' : ''}נוצר ונחתם באמצעות SOON. ${esc(LEGAL_DISCLAIMER)}</div>
</div>
</body></html>`;
}
