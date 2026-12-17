/**
 * "המסמכים שלי": expenses (with receipt scans) and the documents a business issues to clients
 * (receipts, quotes, payment requests): issue, PDF, print, public share link, cancel, email to
 * the accountant, and the period export (CSV / ZIP / email).
 *
 * Issued documents are never edited or deleted. A mistake is cancelled: the number is kept and
 * the document is marked מבוטל.
 */
import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';

import {
  DOCUMENT_KINDS,
  documentCancelSchema,
  documentEmailSchema,
  documentInputSchema,
  documentsExportSchema,
  documentsPeriodSchema,
  expenseInputSchema,
  isIsoDate,
  todayIso,
  type ClientDocumentDTO,
  type DocumentIssuedDTO,
  type DocumentKind,
  type DocumentPrefillDTO,
  type ExpenseDTO,
  type PaymentMethod,
} from '@soon/shared';

import { db } from '../db';
import { clientDocument, conversation, lead, leadPayment, message, user, vendor, vendorExpense, wedding, weddingMember } from '../db/schema';
import { badRequest, conflict, isUniqueViolation, isUuid, notFound } from '../http';
import { parseBody, requireOwnVendor } from '../session';
import { dots, documentHtml } from '../services/document-html';
import { mailAvailable } from '../services/mailer';
import { closePdfBrowser, PdfUnavailableError } from '../services/pdf';
import { allow } from '../services/rate-limit';
import { storage } from '../storage';
import { vendorScope } from './uploads';
import {
  accountEmailOf,
  autoSendTarget,
  contentDisposition,
  docSettings,
  documentPdf,
  documentPrintHtml,
  issuerSnapshot,
  loadPeriod,
  pdfFileNames,
  periodCsv,
  periodLabel,
  periodZip,
  publicPdfUrl,
  sendDocumentMail,
  sendExpenseMail,
  sendPeriodExport,
  verifyPublicFile,
} from '../services/vendor-documents';

type VendorRow = typeof vendor.$inferSelect;
type DocumentRow = typeof clientDocument.$inferSelect;

const toExpense = (r: typeof vendorExpense.$inferSelect): ExpenseDTO => ({
  id: r.id,
  title: r.title,
  amountAgorot: r.amountAgorot,
  spentOn: r.spentOn,
  category: r.category as ExpenseDTO['category'],
  receiptUrl: r.receiptUrl,
  note: r.note,
  emailedAt: r.emailedAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

const toDocument = (r: DocumentRow, v: VendorRow): ClientDocumentDTO => {
  const issuer = r.issuer ?? issuerSnapshot(v);
  return {
    id: r.id,
    kind: r.kind as ClientDocumentDTO['kind'],
    number: r.number,
    issuedOn: r.issuedOn,
    leadId: r.leadId,
    clientName: r.clientName,
    clientPhone: r.clientPhone,
    clientEmail: r.clientEmail,
    clientAddress: r.clientAddress,
    clientIdNumber: r.clientIdNumber,
    description: r.description,
    amountAgorot: r.amountAgorot,
    paymentMethod: r.paymentMethod as ClientDocumentDTO['paymentMethod'],
    leadPaymentId: r.leadPaymentId,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelReason: r.cancelReason,
    emailedAt: r.emailedAt?.toISOString() ?? null,
    pdfUrl: publicPdfUrl(r.id),
    issuer: { ...issuer, logoUrl: v.logoUrl },
    createdAt: r.createdAt.toISOString(),
  };
};

function range(q: { from?: string; to?: string }) {
  const today = todayIso();
  const from = isIsoDate(q.from) ? q.from : `${today.slice(0, 4)}-01-01`;
  const to = isIsoDate(q.to) ? q.to : `${today.slice(0, 4)}-12-31`;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Runs a job after the response is on its way; errors are logged, never thrown. */
/** An expense scan must be a file this vendor uploaded to our storage (empty is fine). */
function ownScan(url: string | null | undefined, vendorId: string) {
  return !url || storage.keyIfOwned(url, vendorScope(vendorId)) !== null;
}

function later(app: FastifyInstance, job: () => Promise<unknown>) {
  setImmediate(() => {
    job().catch((err) => app.log.error({ err }, 'background job failed'));
  });
}

async function sendPdf(reply: FastifyReply, row: DocumentRow, v: VendorRow, disposition: 'inline' | 'attachment', app: FastifyInstance) {
  try {
    const pdf = await documentPdf(row, v, app.log);
    return reply
      .header('Content-Type', 'application/pdf')
      .header('Content-Disposition', contentDisposition(disposition, pdfFileNames(row)))
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(pdf);
  } catch (err) {
    if (err instanceof PdfUnavailableError) {
      app.log.error(err.message);
      return reply.status(503).send({ error: 'הפקת PDF לא זמינה כרגע בשרת. נסו שוב מאוחר יותר.' });
    }
    app.log.error({ err, documentId: row.id }, 'PDF render failed');
    return reply.status(500).send({ error: 'לא הצלחנו להכין את קובץ ה־PDF. נסו שוב.' });
  }
}

/** "Couple wrote in the thread" (same rule as the CRM): only then a partner's contacts show. */
function coupleWroteSql(ownerUserId: string) {
  return sql<boolean>`exists (select 1 from ${conversation} c join ${message} m on m.conversation_id = c.id
    where (c.lead_id = ${lead.id} or (c.vendor_id = ${lead.vendorId} and c.wedding_id = ${lead.weddingId}))
      and m.sender_user_id <> ${ownerUserId} and m.kind is null)`;
}
const couplePhoneSql = sql<string | null>`(select u.phone from ${weddingMember} wm join ${user} u on u.id = wm.user_id
  where wm.wedding_id = ${lead.weddingId} and u.phone is not null order by wm.created_at limit 1)`;
const coupleEmailSql = sql<string | null>`(select u.email from ${weddingMember} wm join ${user} u on u.id = wm.user_id
  where wm.wedding_id = ${lead.weddingId} order by wm.created_at limit 1)`;

export async function documentRoutes(app: FastifyInstance) {
  app.addHook('onClose', async () => {
    await closePdfBrowser();
  });

  // ----- expenses -----
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/vendors/me/expenses', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const { from, to } = range(request.query);
    const rows = await db
      .select()
      .from(vendorExpense)
      .where(and(eq(vendorExpense.vendorId, ctx.vendor.id), gte(vendorExpense.spentOn, from), lte(vendorExpense.spentOn, to)))
      .orderBy(desc(vendorExpense.spentOn), desc(vendorExpense.createdAt));
    return rows.map(toExpense);
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/expenses/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const [row] = await db
      .select()
      .from(vendorExpense)
      .where(and(eq(vendorExpense.id, request.params.id), eq(vendorExpense.vendorId, ctx.vendor.id)));
    return row ? toExpense(row) : notFound(reply);
  });

  app.post('/api/vendors/me/expenses', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(expenseInputSchema, request.body, reply);
    if (!b) return;
    if (!ownScan(b.receiptUrl, ctx.vendor.id)) return badRequest(reply, 'צילום הקבלה לא נמצא. צרפו אותו שוב.', 'receiptUrl');
    const [row] = await db
      .insert(vendorExpense)
      .values({
        vendorId: ctx.vendor.id,
        title: b.title,
        amountAgorot: b.amount,
        spentOn: b.spentOn,
        category: b.category,
        receiptUrl: b.receiptUrl ?? null,
        note: b.note ?? null,
      })
      .returning();
    // A receipt scan goes to the accountant (or the vendor's own inbox) automatically.
    if (row!.receiptUrl && mailAvailable) later(app, () => sendExpenseMail(row!.id, ctx.vendor.id, 'auto', app.log));
    return reply.status(201).send(toExpense(row!));
  });

  app.patch<{ Params: { id: string } }>('/api/vendors/me/expenses/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(expenseInputSchema.partial(), request.body, reply);
    if (!b) return;
    const [before] = await db
      .select({ receiptUrl: vendorExpense.receiptUrl })
      .from(vendorExpense)
      .where(and(eq(vendorExpense.id, request.params.id), eq(vendorExpense.vendorId, ctx.vendor.id)));
    if (!before) return notFound(reply);
    if (b.receiptUrl !== before.receiptUrl && !ownScan(b.receiptUrl, ctx.vendor.id)) {
      return badRequest(reply, 'צילום הקבלה לא נמצא. צרפו אותו שוב.', 'receiptUrl');
    }
    const set: Partial<typeof vendorExpense.$inferInsert> = {};
    if (b.title !== undefined) set.title = b.title;
    if (b.amount !== undefined) set.amountAgorot = b.amount;
    if (b.spentOn !== undefined) set.spentOn = b.spentOn;
    if (b.category !== undefined) set.category = b.category;
    if (b.receiptUrl !== undefined) set.receiptUrl = b.receiptUrl;
    if (b.note !== undefined) set.note = b.note;
    const newScan = Boolean(b.receiptUrl && b.receiptUrl !== before.receiptUrl);
    if (newScan) set.emailedAt = null; // a new scan is sent again
    const [row] = await db
      .update(vendorExpense)
      .set(set)
      .where(and(eq(vendorExpense.id, request.params.id), eq(vendorExpense.vendorId, ctx.vendor.id)))
      .returning();
    if (!row) return notFound(reply);
    if (b.receiptUrl !== undefined && before.receiptUrl && before.receiptUrl !== row.receiptUrl) {
      later(app, () => storage.remove(before.receiptUrl!, vendorScope(ctx.vendor.id)));
    }
    if (newScan && mailAvailable) later(app, () => sendExpenseMail(row.id, ctx.vendor.id, 'auto', app.log));
    return toExpense(row);
  });

  app.delete<{ Params: { id: string } }>('/api/vendors/me/expenses/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const [gone] = await db
      .delete(vendorExpense)
      .where(and(eq(vendorExpense.id, request.params.id), eq(vendorExpense.vendorId, ctx.vendor.id)))
      .returning({ receiptUrl: vendorExpense.receiptUrl });
    if (gone?.receiptUrl) later(app, () => storage.remove(gone.receiptUrl!, vendorScope(ctx.vendor.id)));
    return { ok: true };
  });

  /** Send one expense scan by email now. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/expenses/:id/email', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(documentEmailSchema, request.body, reply);
    if (!b) return;
    if (await mailBlocked(reply, ctx.vendor, b.to)) return;
    const exists = await db.$count(vendorExpense, and(eq(vendorExpense.id, request.params.id), eq(vendorExpense.vendorId, ctx.vendor.id)));
    if (!exists) return notFound(reply);
    const ok = await sendExpenseMail(request.params.id, ctx.vendor.id, b.to, app.log);
    return ok ? { ok: true } : reply.status(502).send({ error: 'השליחה לא הצליחה. נסו שוב בעוד כמה דקות.' });
  });

  // ----- client documents -----
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/vendors/me/documents', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const { from, to } = request.query;
    const rows = await db
      .select()
      .from(clientDocument)
      .where(
        and(
          eq(clientDocument.vendorId, ctx.vendor.id),
          isIsoDate(from) ? gte(clientDocument.issuedOn, from) : undefined,
          isIsoDate(to) ? lte(clientDocument.issuedOn, to) : undefined,
        ),
      )
      .orderBy(desc(clientDocument.issuedOn), desc(clientDocument.createdAt))
      .limit(2000);
    return rows.map((r) => toDocument(r, ctx.vendor));
  });

  /** The new-document form, filled from a client and one of their payments. */
  app.get<{ Querystring: { kind?: string; leadId?: string; paymentId?: string; deposit?: string } }>('/api/vendors/me/documents/prefill', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const q = request.query;
    const kind: DocumentKind = DOCUMENT_KINDS.some((k) => k.key === q.kind) ? (q.kind as DocumentKind) : 'receipt';
    let leadId = isUuid(q.leadId) ? q.leadId : null;
    let payment: typeof leadPayment.$inferSelect | null = null;
    // A contract's deposit (from the "receipt for the deposit?" step after sending a contract).
    const depositRaw = /^\d{1,10}$/.test(q.deposit ?? '') ? Number(q.deposit) : 0;
    const deposit = depositRaw > 0 && depositRaw <= 1_000_000_000 ? depositRaw : null;
    if (q.paymentId) {
      if (!isUuid(q.paymentId)) return notFound(reply);
      const [p] = await db
        .select({ p: leadPayment })
        .from(leadPayment)
        .innerJoin(lead, eq(lead.id, leadPayment.leadId))
        .where(and(eq(leadPayment.id, q.paymentId), eq(lead.vendorId, ctx.vendor.id)));
      if (!p) return notFound(reply);
      if (leadId && leadId !== p.p.leadId) return badRequest(reply, 'Payment of another client', 'paymentId');
      payment = p.p;
      leadId = p.p.leadId;
    }
    let client: {
      name: string;
      phone: string | null;
      email: string | null;
      address: string | null;
      idNumber: string | null;
      eventDate: string | null;
      quoted: number | null;
    } | null = null;
    if (leadId) {
      const [l] = await db
        .select({
          l: lead,
          coupleNames: sql<string | null>`${wedding.partner1Name} || ' ו' || ${wedding.partner2Name}`,
          weddingDate: wedding.weddingDate,
          wrote: coupleWroteSql(ctx.vendor.ownerUserId),
          couplePhone: couplePhoneSql,
          coupleEmail: coupleEmailSql,
        })
        .from(lead)
        .leftJoin(wedding, eq(wedding.id, lead.weddingId))
        .where(and(eq(lead.id, leadId), eq(lead.vendorId, ctx.vendor.id)));
      if (!l) return notFound(reply);
      // A partner's own contact details only once they wrote, or the deal is booked (privacy rule).
      const shareCouple = Boolean(l.wrote) || ['booked', 'completed'].includes(l.l.status);
      client = {
        name: l.l.clientName ?? l.coupleNames ?? '',
        phone: l.l.clientPhone ?? (shareCouple ? l.couplePhone : null),
        email: l.l.clientEmail ?? (shareCouple && !l.coupleEmail?.endsWith('@demo.soon') ? l.coupleEmail : null),
        address: l.l.clientAddress,
        idNumber: l.l.clientIdNumber,
        eventDate: l.l.eventDate ?? l.weddingDate ?? null,
        quoted: l.l.quotedPriceAgorot,
      };
    }
    const [[next], existing, accountEmail] = await Promise.all([
      db
        .select({ n: sql<number>`coalesce(max(${clientDocument.number}), 0)::int + 1` })
        .from(clientDocument)
        .where(and(eq(clientDocument.vendorId, ctx.vendor.id), eq(clientDocument.kind, kind))),
      payment
        ? db
            .select({ id: clientDocument.id, number: clientDocument.number })
            .from(clientDocument)
            .where(and(eq(clientDocument.leadPaymentId, payment.id), eq(clientDocument.kind, kind), isNull(clientDocument.cancelledAt)))
            .limit(1)
        : Promise.resolve([]),
      accountEmailOf(ctx.vendor),
    ]);
    const forEvent = client?.eventDate ? ` עבור האירוע ב־${dots(client.eventDate)}` : '';
    const description = payment
      ? `${payment.title}${forEvent}`
      : deposit
        ? `מקדמה${forEvent}`
        : forEvent
          ? forEvent.trim()
          : '';
    const dto: DocumentPrefillDTO = {
      kind,
      nextNumber: next?.n ?? 1,
      leadId,
      leadPaymentId: payment?.id ?? null,
      clientName: client?.name ?? '',
      clientPhone: client?.phone ?? null,
      clientEmail: client?.email ?? null,
      clientAddress: client?.address ?? null,
      clientIdNumber: client?.idNumber ?? null,
      description,
      amountAgorot: payment?.amountAgorot ?? deposit ?? (kind === 'quote' ? (client?.quoted ?? null) : null),
      paymentMethod: (payment?.method as PaymentMethod | null) ?? null,
      issuedOn: todayIso(),
      existing: existing[0] ?? null,
      autoSend: autoSendTarget(ctx.vendor, accountEmail),
    };
    return dto;
  });

  /** CSV of a month / year (documents, expenses, totals). */
  app.get<{ Querystring: { period?: string } }>('/api/vendors/me/documents/export.csv', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const period = documentsPeriodSchema.safeParse(request.query.period);
    if (!period.success) return badRequest(reply, 'תקופה לא תקינה', 'period');
    const data = await loadPeriod(ctx.vendor.id, period.data);
    const label = periodLabel(period.data);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', contentDisposition('attachment', { utf8: `סיכום ${label}.csv`, ascii: `soon-${period.data}.csv` }))
      .header('Cache-Control', 'private, no-store')
      .send(periodCsv(ctx.vendor, period.data, data));
  });

  /** ZIP of a month / year: the CSV, every document PDF and the expense scans. */
  app.get<{ Querystring: { period?: string } }>('/api/vendors/me/documents/export.zip', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const period = documentsPeriodSchema.safeParse(request.query.period);
    if (!period.success) return badRequest(reply, 'תקופה לא תקינה', 'period');
    if (!allow(`doc-zip:${ctx.vendor.id}`, 6, 10 * 60_000)) return reply.status(429).send({ error: 'יותר מדי הורדות. נסו שוב בעוד כמה דקות.' });
    try {
      const data = await loadPeriod(ctx.vendor.id, period.data);
      const { zip } = await periodZip(ctx.vendor, period.data, data, app.log);
      return reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', contentDisposition('attachment', { utf8: `מסמכים ${periodLabel(period.data)}.zip`, ascii: `soon-${period.data}.zip` }))
        .header('Cache-Control', 'private, no-store')
        .send(zip);
    } catch (err) {
      if (err instanceof PdfUnavailableError) return reply.status(503).send({ error: 'הפקת PDF לא זמינה כרגע בשרת.' });
      throw err;
    }
  });

  /** Email a month / year to the accountant now (runs in the background). */
  app.post('/api/vendors/me/documents/export', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(documentsExportSchema, request.body, reply);
    if (!b) return;
    if (await mailBlocked(reply, ctx.vendor, b.to)) return;
    if (!allow(`doc-export:${ctx.vendor.id}`, 3, 10 * 60_000)) return reply.status(429).send({ error: 'כבר שלחתם כמה פעמים. נסו שוב בעוד כמה דקות.' });
    later(app, () => sendPeriodExport(ctx.vendor.id, b.period, b.to, app.log));
    return reply.status(202).send({ ok: true, to: b.to === 'accountant' ? docSettings(ctx.vendor).accountantEmail : null });
  });

  app.get<{ Params: { id: string } }>('/api/vendors/me/documents/:id', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const row = await ownDocument(ctx.vendor.id, request.params.id);
    return row ? toDocument(row, ctx.vendor) : notFound(reply);
  });

  /** The document as a PDF file (?download=1 → attachment). */
  app.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/vendors/me/documents/:id/pdf', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const row = await ownDocument(ctx.vendor.id, request.params.id);
    if (!row) return notFound(reply);
    if (!allow(`doc-pdf:${ctx.vendor.id}`, 60, 60_000)) return reply.status(429).send({ error: 'יותר מדי בקשות. נסו שוב בעוד דקה.' });
    return sendPdf(reply, row, ctx.vendor, request.query.download ? 'attachment' : 'inline', app);
  });

  /** The same A4 page as HTML, for printing in the browser (only the document is printed). */
  app.get<{ Params: { id: string } }>('/api/vendors/me/documents/:id/print', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const row = await ownDocument(ctx.vendor.id, request.params.id);
    if (!row) return notFound(reply);
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'")
      .send(await documentPrintHtml(row, ctx.vendor));
  });

  /** Issue a document. Numbers run per business and kind, are given here and never reused. */
  app.post('/api/vendors/me/documents', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(documentInputSchema, request.body, reply);
    if (!b) return;
    let leadId = b.leadId ?? null;
    if (b.leadPaymentId) {
      const [p] = await db
        .select({ leadId: leadPayment.leadId })
        .from(leadPayment)
        .innerJoin(lead, eq(lead.id, leadPayment.leadId))
        .where(and(eq(leadPayment.id, b.leadPaymentId), eq(lead.vendorId, ctx.vendor.id)));
      if (!p) return badRequest(reply, 'Unknown payment', 'leadPaymentId');
      if (leadId && leadId !== p.leadId) return badRequest(reply, 'Payment of another client', 'leadPaymentId');
      leadId = p.leadId;
      const [dup] = await db
        .select({ id: clientDocument.id, number: clientDocument.number })
        .from(clientDocument)
        .where(and(eq(clientDocument.leadPaymentId, b.leadPaymentId), eq(clientDocument.kind, b.kind), isNull(clientDocument.cancelledAt)))
        .limit(1);
      if (dup && b.kind === 'receipt') return conflict(reply, `כבר הופקה קבלה מס׳ ${dup.number} לתשלום הזה`, { existingId: dup.id });
    }
    if (leadId && !b.leadPaymentId) {
      const ok = await db.$count(lead, and(eq(lead.id, leadId), eq(lead.vendorId, ctx.vendor.id)));
      if (!ok) return badRequest(reply, 'Unknown client', 'leadId');
    }
    const clientAddress = b.clientAddress?.trim() || null;
    const clientIdNumber = b.clientIdNumber?.trim() || null;
    let row: DocumentRow | undefined;
    for (let attempt = 0; attempt < 4 && !row; attempt++) {
      try {
        [row] = await db
          .insert(clientDocument)
          .values({
            vendorId: ctx.vendor.id,
            kind: b.kind,
            number: sql`coalesce((select max(cd.number) from client_document cd where cd.vendor_id = ${ctx.vendor.id} and cd.kind = ${b.kind}), 0) + 1`,
            issuedOn: b.issuedOn,
            leadId,
            leadPaymentId: b.leadPaymentId ?? null,
            clientName: b.clientName,
            clientPhone: b.clientPhone ?? null,
            clientEmail: b.clientEmail ?? null,
            clientAddress,
            clientIdNumber,
            description: b.description,
            amountAgorot: b.amount,
            paymentMethod: b.paymentMethod ?? null,
            issuer: issuerSnapshot(ctx.vendor),
          })
          .returning();
      } catch (err) {
        if (!isUniqueViolation(err)) throw err; // two documents at once: take the next number
      }
    }
    if (!row) return conflict(reply, 'נסו שוב');
    // Fill the client's card with details typed here for the first time (next receipt is prefilled).
    if (leadId && (clientAddress || clientIdNumber)) {
      await db
        .update(lead)
        .set({
          clientAddress: sql`coalesce(${lead.clientAddress}, ${clientAddress})`,
          clientIdNumber: sql`coalesce(${lead.clientIdNumber}, ${clientIdNumber})`,
        })
        .where(and(eq(lead.id, leadId), eq(lead.vendorId, ctx.vendor.id)));
    }
    const autoSend = autoSendTarget(ctx.vendor, await accountEmailOf(ctx.vendor));
    const issued = row;
    if (autoSend) later(app, () => sendDocumentMail(issued.id, ctx.vendor.id, 'auto', app.log));
    const dto: DocumentIssuedDTO = { ...toDocument(row, ctx.vendor), autoSend };
    return reply.status(201).send(dto);
  });

  /** Cancel an issued document: the number stays taken and the document is marked מבוטל. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/documents/:id/cancel', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(documentCancelSchema, request.body, reply);
    if (!b) return;
    const [row] = await db
      .update(clientDocument)
      .set({ cancelledAt: new Date(), cancelReason: b.reason })
      .where(and(eq(clientDocument.id, request.params.id), eq(clientDocument.vendorId, ctx.vendor.id), isNull(clientDocument.cancelledAt)))
      .returning();
    if (!row) {
      const existing = await ownDocument(ctx.vendor.id, request.params.id);
      return existing ? conflict(reply, 'המסמך כבר בוטל') : notFound(reply);
    }
    // Whoever got the document gets the cancellation too.
    if (autoSendTarget(ctx.vendor, await accountEmailOf(ctx.vendor))) later(app, () => sendDocumentMail(row.id, ctx.vendor.id, 'auto', app.log));
    return toDocument(row, ctx.vendor);
  });

  /** Email the document now: to the accountant (copy to the vendor) or to the vendor. */
  app.post<{ Params: { id: string } }>('/api/vendors/me/documents/:id/email', async (request, reply) => {
    const ctx = await requireOwnVendor(request, reply);
    if (!ctx) return;
    const b = await parseBody(documentEmailSchema, request.body, reply);
    if (!b) return;
    const row = await ownDocument(ctx.vendor.id, request.params.id);
    if (!row) return notFound(reply);
    if (await mailBlocked(reply, ctx.vendor, b.to)) return;
    if (!allow(`doc-mail:${ctx.vendor.id}`, 20, 10 * 60_000)) return reply.status(429).send({ error: 'יותר מדי שליחות. נסו שוב בעוד כמה דקות.' });
    const ok = await sendDocumentMail(row.id, ctx.vendor.id, b.to, app.log);
    if (!ok) return reply.status(502).send({ error: 'השליחה לא הצליחה. נסו שוב בעוד כמה דקות.' });
    const [fresh] = await db.select().from(clientDocument).where(eq(clientDocument.id, row.id));
    return toDocument(fresh ?? row, ctx.vendor);
  });

  /**
   * Public PDF behind an unguessable signed link (shared with the client by WhatsApp / email).
   * No sign-in; rate-limited per address.
   */
  app.get<{ Params: { file: string } }>('/api/documents/:file', async (request, reply) => {
    const id = verifyPublicFile(request.params.file);
    if (!id) return notFound(reply);
    if (!allow(`doc-public:${request.ip}`, 30, 60_000)) return reply.status(429).send({ error: 'Too many requests' });
    const [found] = await db
      .select({ d: clientDocument, v: vendor })
      .from(clientDocument)
      .innerJoin(vendor, eq(vendor.id, clientDocument.vendorId))
      .where(eq(clientDocument.id, id));
    if (!found) return notFound(reply);
    reply.header('X-Robots-Tag', 'noindex');
    return sendPdf(reply, found.d, found.v, 'inline', app);
  });

  async function ownDocument(vendorId: string, id: string) {
    if (!isUuid(id)) return null;
    const [row] = await db
      .select()
      .from(clientDocument)
      .where(and(eq(clientDocument.id, id), eq(clientDocument.vendorId, vendorId)));
    return row ?? null;
  }

  /**
   * Sends 503 when mail is off, 400 when there is nobody to send to, and returns true then.
   * (Returns a boolean, not the reply: a Fastify reply is thenable, so awaiting it loses it.)
   */
  async function mailBlocked(reply: FastifyReply, v: VendorRow, to: 'accountant' | 'vendor') {
    if (!mailAvailable) {
      void reply.status(503).send({ error: 'שליחת מיילים עדיין לא מופעלת בשרת.' });
      return true;
    }
    const s = docSettings(v);
    if (to === 'accountant' && !s.accountantEmail) {
      void badRequest(reply, 'הוסיפו קודם את המייל של רואה החשבון בהגדרות', 'to');
      return true;
    }
    if (to === 'vendor' && !(s.documentsEmail ?? (await accountEmailOf(v)))) {
      void badRequest(reply, 'אין כתובת מייל לשליחה', 'to');
      return true;
    }
    return false;
  }
}

// Re-exported for tests / scripts that render a document without a request.
export { documentHtml };
