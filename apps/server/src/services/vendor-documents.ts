/**
 * Vendor documents ("המסמכים שלי"): PDFs of issued documents, the public share link, and the
 * emails to the vendor and their accountant (issued documents, expense scans, monthly export).
 *
 * Email jobs run after the HTTP response. They never throw; failures are logged and the
 * document simply stays "not emailed" (emailedAt null), so it can be sent again by hand.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import { DEFAULT_VENDOR_SETTINGS, EXPENSE_CATEGORIES } from '@soon/shared';

import { db } from '../db';
import { clientDocument, leadPayment, user, vendor, vendorExpense } from '../db/schema';
import { env } from '../env';
import { vendorScope } from '../routes/uploads';
import { storage } from '../storage';
import { docNumber, documentHtml, dots, emailBodies, kindLabel, methodLabel, money, type PrintableDocument } from './document-html';
import { mailAvailable, noteMailOff, sendMail, type MailAttachment } from './mailer';
import { renderPdf } from './pdf';
import { zip, type ZipEntry } from './zip';

type VendorRow = typeof vendor.$inferSelect;
type DocumentRow = typeof clientDocument.$inferSelect;
type ExpenseRow = typeof vendorExpense.$inferSelect;
export type IssuerSnapshot = NonNullable<DocumentRow['issuer']>;

const publicBase = () => env.BETTER_AUTH_URL.replace(/\/$/, '');

// ---------- settings and recipients ----------
export function docSettings(v: VendorRow) {
  const s = v.settings ?? {};
  return {
    accountantEmail: s.accountantEmail ?? DEFAULT_VENDOR_SETTINGS.accountantEmail,
    documentsEmail: s.documentsEmail ?? DEFAULT_VENDOR_SETTINGS.documentsEmail,
    autoSendToAccountant: s.autoSendToAccountant ?? DEFAULT_VENDOR_SETTINGS.autoSendToAccountant,
  };
}

/** Demo accounts (and empty values) never get mail. */
const deliverable = (email: string | null | undefined) => {
  const e = email?.trim();
  return e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !e.toLowerCase().endsWith('@demo.soon') ? e : null;
};

export async function accountEmailOf(v: VendorRow): Promise<string | null> {
  const [u] = await db.select({ email: user.email }).from(user).where(eq(user.id, v.ownerUserId));
  return u?.email ?? null;
}

type Target = 'auto' | 'accountant' | 'vendor';
type Recipients = { to: string; cc?: string; replyTo?: string; toAccountant: boolean; vendorEmail: string | null };

function recipients(v: VendorRow, accountEmail: string | null, target: Target): Recipients | null {
  const s = docSettings(v);
  const vendorEmail = deliverable(s.documentsEmail ?? accountEmail);
  const accountant = deliverable(s.accountantEmail);
  if (target === 'accountant' || (target === 'auto' && accountant && s.autoSendToAccountant)) {
    if (!accountant) return null;
    const cc = vendorEmail && vendorEmail.toLowerCase() !== accountant.toLowerCase() ? vendorEmail : undefined;
    return { to: accountant, cc, replyTo: vendorEmail ?? undefined, toAccountant: true, vendorEmail };
  }
  return vendorEmail ? { to: vendorEmail, toAccountant: false, vendorEmail } : null;
}

/** Where an issued document's copy goes automatically (for the app's "saved / sent" message). */
export function autoSendTarget(v: VendorRow, accountEmail: string | null): 'accountant' | 'vendor' | null {
  if (!mailAvailable) return null;
  const r = recipients(v, accountEmail, 'auto');
  return r ? (r.toAccountant ? 'accountant' : 'vendor') : null;
}

// ---------- the public share link ----------
function sign(id: string) {
  return createHmac('sha256', env.BETTER_AUTH_SECRET).update(`doc:${id}`).digest('base64url').slice(0, 24);
}

/** A link anyone with it can open (for the client): unguessable, tied to one document. */
export function publicPdfUrl(id: string) {
  return `${publicBase()}/api/documents/${id}.${sign(id)}.pdf`;
}

/** "<uuid>.<sig>.pdf" → the document id, or null when the signature is wrong. */
export function verifyPublicFile(file: string): string | null {
  const m = /^([0-9a-f-]{36})\.([\w-]{24})\.pdf$/i.exec(file);
  if (!m) return null;
  const [, id, sig] = m as unknown as [string, string, string];
  const want = Buffer.from(sign(id));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

// ---------- fetching our own stored files (logo, scans) ----------
async function fetchLimited(url: string, maxBytes: number, timeoutMs: number): Promise<{ data: Buffer; type: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!res.ok || !res.body) return null;
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) return null;
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return { data: Buffer.concat(chunks), type: (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() };
  } catch {
    return null;
  }
}

const logoCache = new Map<string, string | null>();

/** The vendor's logo as a data: URI, only when it is a file in our own storage. */
async function logoDataUri(v: VendorRow): Promise<string | null> {
  const url = v.logoUrl;
  if (!url || !storage.keyIfOwned(url, vendorScope(v.id))) return null;
  if (logoCache.has(url)) return logoCache.get(url)!;
  const file = await fetchLimited(url, 1_500_000, 4000);
  const uri = file && /^image\/(png|jpe?g|webp|gif)$/.test(file.type) ? `data:${file.type};base64,${file.data.toString('base64')}` : null;
  if (logoCache.size > 200) logoCache.clear();
  logoCache.set(url, uri);
  return uri;
}

const SCAN_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** An expense scan from our storage (this vendor's folder only), at most 8 MB. */
async function fetchScan(v: VendorRow, url: string | null): Promise<{ data: Buffer; type: string; ext: string } | null> {
  if (!url || !storage.keyIfOwned(url, vendorScope(v.id))) return null;
  const file = await fetchLimited(url, 8_000_000, 10_000);
  const ext = file ? SCAN_TYPES[file.type] : undefined;
  return file && ext ? { ...file, ext } : null;
}

// ---------- PDFs ----------
export function issuerSnapshot(v: VendorRow): IssuerSnapshot {
  return { businessName: v.businessName, taxId: v.taxId, address: v.businessAddress, phone: v.phone, email: v.email };
}

async function paidOnOf(leadPaymentId: string | null) {
  if (!leadPaymentId) return null;
  const [p] = await db.select({ paidAt: leadPayment.paidAt }).from(leadPayment).where(eq(leadPayment.id, leadPaymentId));
  return p?.paidAt ?? null;
}

async function printable(row: DocumentRow, v: VendorRow): Promise<PrintableDocument> {
  const issuer = row.issuer ?? issuerSnapshot(v);
  return {
    kind: row.kind,
    number: row.number,
    issuedOn: row.issuedOn,
    clientName: row.clientName,
    clientPhone: row.clientPhone,
    clientEmail: row.clientEmail,
    clientAddress: row.clientAddress,
    clientIdNumber: row.clientIdNumber,
    description: row.description,
    amountAgorot: row.amountAgorot,
    paymentMethod: row.paymentMethod,
    paidOn: row.kind === 'receipt' ? await paidOnOf(row.leadPaymentId) : null,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt,
    issuer: { ...issuer, logoDataUri: await logoDataUri(v) },
  };
}

/** The A4 HTML page of a document (for printing in the browser). */
export async function documentPrintHtml(row: DocumentRow, v: VendorRow) {
  return documentHtml(await printable(row, v));
}

export async function documentPdf(row: DocumentRow, v: VendorRow, log?: FastifyBaseLogger): Promise<Buffer> {
  const doc = await printable(row, v);
  const key = [row.id, row.cancelledAt?.getTime() ?? 0, v.logoUrl ?? '', row.issuer ? 'snap' : v.updatedAt.getTime(), doc.paidOn?.getTime() ?? 0].join(':');
  return renderPdf(documentHtml(doc), { cacheKey: key, log });
}

const ASCII_KIND: Record<string, string> = { receipt: 'receipt', quote: 'quote', payment_request: 'payment-request' };

/** File names: Hebrew for people, ASCII fallback for old clients. */
export function pdfFileNames(row: Pick<DocumentRow, 'kind' | 'number' | 'clientName'>) {
  const client = row.clientName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return {
    utf8: `${kindLabel(row.kind)} ${docNumber(row.number)}${client ? ` - ${client}` : ''}.pdf`,
    ascii: `${ASCII_KIND[row.kind] ?? 'document'}-${docNumber(row.number)}.pdf`,
  };
}

export function contentDisposition(kind: 'inline' | 'attachment', names: { utf8: string; ascii: string }) {
  return `${kind}; filename="${names.ascii}"; filename*=UTF-8''${encodeURIComponent(names.utf8)}`;
}

// ---------- emails ----------
const footerFor = (v: VendorRow) =>
  `המייל נשלח אוטומטית מ־SOON בשם ${v.businessName}. אפשר להשיב למייל הזה: התשובה תגיע ישירות לעסק. את השליחה האוטומטית משנים בהגדרות העסק באפליקציה.`;

const vendorLabel = (v: VendorRow, vendorEmail: string | null) => (vendorEmail ? `${v.businessName} (${vendorEmail})` : v.businessName);

async function loadDocument(id: string, vendorId: string) {
  const [row] = await db
    .select({ d: clientDocument, v: vendor })
    .from(clientDocument)
    .innerJoin(vendor, eq(vendor.id, clientDocument.vendorId))
    .where(and(eq(clientDocument.id, id), eq(clientDocument.vendorId, vendorId)));
  return row ?? null;
}

/**
 * Emails one document as a PDF. 'auto' = the accountant (copy to the vendor) when set and
 * auto-send is on, else the vendor's own copy. Returns true when the mail was accepted.
 */
export async function sendDocumentMail(id: string, vendorId: string, target: Target, log: FastifyBaseLogger): Promise<boolean> {
  try {
    if (!mailAvailable) return noteMailOff(log);
    const found = await loadDocument(id, vendorId);
    if (!found) return false;
    const { d, v } = found;
    const r = recipients(v, await accountEmailOf(v), target);
    if (!r) return false;
    const pdf = await documentPdf(d, v, log);
    const kind = kindLabel(d.kind);
    const num = docNumber(d.number);
    const cancelled = d.cancelledAt != null;
    const method = methodLabel(d.paymentMethod);
    const rows: [string, string][] = [
      ['מסמך', `${kind} מס׳ ${num}`],
      ['תאריך', dots(d.issuedOn)],
      ['לקוח', d.clientName],
      ['סכום', money(d.amountAgorot)],
      ...(method ? ([['אמצעי תשלום', method]] as [string, string][]) : []),
      ...(cancelled ? ([['סטטוס', `בוטל${d.cancelReason ? ` (${d.cancelReason})` : ''}`]] as [string, string][]) : []),
    ];
    const who = vendorLabel(v, r.vendorEmail);
    const intro = r.toAccountant
      ? [
          'שלום,',
          cancelled
            ? `${who} ביטל/ה את ${kind} מס׳ ${num}. המספר נשמר ואינו בשימוש חוזר. מצורף המסמך עם סימון "מבוטל".`
            : `${who} הפיק/ה ${kind} חדשה ב־SOON. המסמך מצורף כקובץ PDF.`,
        ]
      : [
          cancelled
            ? `ביטלתם את ${kind} מס׳ ${num}. מצורף העתק עם סימון "מבוטל", לתיק שלכם.`
            : `הפקתם ${kind} מס׳ ${num}. מצורף העתק PDF לתיק שלכם. המסמך שמור גם ב"המסמכים שלי" באפליקציה.`,
        ];
    const { html, text } = emailBodies({
      title: `${cancelled ? 'ביטול ' : ''}${kind} מס׳ ${num} · ${v.businessName}`,
      intro,
      rows,
      outro: r.toAccountant ? [`לשאלות אפשר להשיב למייל הזה. התשובה תגיע אל ${v.businessName}.`] : [],
      footer: footerFor(v),
    });
    const ok = await sendMail(
      {
        to: r.to,
        cc: r.cc,
        replyTo: r.replyTo,
        subject: `${cancelled ? 'ביטול ' : ''}${kind} ${num} · ${v.businessName}`,
        html,
        text,
        fromName: `${v.businessName} דרך SOON`,
        attachments: [{ filename: pdfFileNames(d).utf8, content: pdf, contentType: 'application/pdf' }],
      },
      log,
    );
    if (ok) await db.update(clientDocument).set({ emailedAt: new Date() }).where(eq(clientDocument.id, d.id));
    return ok;
  } catch (err) {
    log.error({ err, documentId: id }, 'document email failed');
    return false;
  }
}

export async function sendExpenseMail(id: string, vendorId: string, target: Target, log: FastifyBaseLogger): Promise<boolean> {
  try {
    if (!mailAvailable) return noteMailOff(log);
    const [found] = await db
      .select({ e: vendorExpense, v: vendor })
      .from(vendorExpense)
      .innerJoin(vendor, eq(vendor.id, vendorExpense.vendorId))
      .where(and(eq(vendorExpense.id, id), eq(vendorExpense.vendorId, vendorId)));
    if (!found) return false;
    const { e, v } = found;
    const r = recipients(v, await accountEmailOf(v), target);
    if (!r) return false;
    const scan = await fetchScan(v, e.receiptUrl);
    const category = EXPENSE_CATEGORIES.find((c) => c.key === e.category)?.label ?? 'אחר';
    const who = vendorLabel(v, r.vendorEmail);
    const rows: [string, string][] = [
      ['הוצאה', e.title],
      ['תאריך', dots(e.spentOn)],
      ['סכום', money(e.amountAgorot)],
      ['קטגוריה', category],
      ...(e.note ? ([['הערה', e.note]] as [string, string][]) : []),
    ];
    const { html, text } = emailBodies({
      title: `הוצאה: ${e.title} · ${v.businessName}`,
      intro: r.toAccountant
        ? ['שלום,', `${who} צירף/ה קבלה על הוצאה ב־SOON. ${scan ? 'הצילום מצורף.' : 'הצילום זמין בקישור.'}`]
        : [`שמרתם הוצאה עם צילום קבלה. ${scan ? 'הצילום מצורף' : 'הצילום זמין בקישור'}, לתיק שלכם.`],
      rows,
      link: !scan && e.receiptUrl ? { label: 'לצילום הקבלה', url: e.receiptUrl } : undefined,
      footer: footerFor(v),
    });
    const attachments: MailAttachment[] = scan
      ? [{ filename: `הוצאה - ${e.title.slice(0, 60).replace(/[\\/:*?"<>|]/g, ' ')} - ${dots(e.spentOn)}.${scan.ext}`, content: scan.data, contentType: scan.type }]
      : [];
    const ok = await sendMail(
      {
        to: r.to,
        cc: r.cc,
        replyTo: r.replyTo,
        subject: `הוצאה: ${e.title} · ${money(e.amountAgorot)} · ${v.businessName}`,
        html,
        text,
        fromName: `${v.businessName} דרך SOON`,
        attachments,
      },
      log,
    );
    if (ok) await db.update(vendorExpense).set({ emailedAt: new Date() }).where(eq(vendorExpense.id, e.id));
    return ok;
  } catch (err) {
    log.error({ err, expenseId: id }, 'expense email failed');
    return false;
  }
}

// ---------- period export (CSV + ZIP) ----------
/** "2026-12" → Dec 2026; "2026" → the whole year. */
export function periodRange(period: string) {
  if (/^\d{4}$/.test(period)) return { from: `${period}-01-01`, to: `${period}-12-31` };
  const [y, m] = period.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, '0')}` };
}

export function periodLabel(period: string) {
  if (/^\d{4}$/.test(period)) return `שנת ${period}`;
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
}

/** Spreadsheet-safe cell: quoted, and text that starts like a formula is neutralised. */
function cell(v: string | number | null | undefined) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${s.replace(/"/g, '""')}"`;
}
const shekels = (agorot: number) => (agorot / 100).toFixed(2);

const MAX_PDFS = 200;
const MAX_ZIP_BYTES = 18_000_000;

export async function loadPeriod(vendorId: string, period: string) {
  const { from, to } = periodRange(period);
  const [docs, expenses] = await Promise.all([
    db
      .select()
      .from(clientDocument)
      .where(and(eq(clientDocument.vendorId, vendorId), gte(clientDocument.issuedOn, from), lte(clientDocument.issuedOn, to)))
      .orderBy(asc(clientDocument.issuedOn), asc(clientDocument.kind), asc(clientDocument.number)),
    db
      .select()
      .from(vendorExpense)
      .where(and(eq(vendorExpense.vendorId, vendorId), gte(vendorExpense.spentOn, from), lte(vendorExpense.spentOn, to)))
      .orderBy(asc(vendorExpense.spentOn), asc(vendorExpense.createdAt)),
  ]);
  const valid = docs.filter((d) => !d.cancelledAt);
  const income = valid.filter((d) => d.kind === 'receipt').reduce((a, d) => a + d.amountAgorot, 0);
  const spent = expenses.reduce((a, e) => a + e.amountAgorot, 0);
  return { from, to, docs, expenses, totals: { income, spent, net: income - spent, receipts: valid.filter((d) => d.kind === 'receipt').length, cancelled: docs.length - valid.length } };
}

/** One CSV (UTF-8 with BOM, opens in Excel in Hebrew): documents, expenses, totals. */
export function periodCsv(v: VendorRow, period: string, data: Awaited<ReturnType<typeof loadPeriod>>): Buffer {
  const lines: string[] = [];
  const row = (...cells: (string | number | null | undefined)[]) => lines.push(cells.map(cell).join(','));
  row(`${v.businessName} · ${periodLabel(period)}`);
  row(`${dots(data.from)} – ${dots(data.to)}`);
  lines.push('');
  row('מסמכים ללקוחות');
  row('סוג', 'מספר', 'תאריך', 'לקוח', 'ת.ז. / ח.פ.', 'תיאור', 'סכום (₪)', 'אמצעי תשלום', 'סטטוס', 'סיבת ביטול');
  for (const d of data.docs) {
    row(
      kindLabel(d.kind),
      docNumber(d.number),
      dots(d.issuedOn),
      d.clientName,
      d.clientIdNumber,
      d.description,
      shekels(d.amountAgorot),
      methodLabel(d.paymentMethod),
      d.cancelledAt ? 'מבוטל' : 'תקף',
      d.cancelReason,
    );
  }
  lines.push('');
  row('הוצאות');
  row('תאריך', 'תיאור', 'קטגוריה', 'סכום (₪)', 'הערה', 'צילום קבלה');
  for (const e of data.expenses) {
    row(dots(e.spentOn), e.title, EXPENSE_CATEGORIES.find((c) => c.key === e.category)?.label ?? 'אחר', shekels(e.amountAgorot), e.note, e.receiptUrl);
  }
  lines.push('');
  row('סיכום');
  row('הכנסות (קבלות תקפות)', shekels(data.totals.income));
  row('הוצאות', shekels(data.totals.spent));
  row('נטו', shekels(data.totals.net));
  return Buffer.concat([Buffer.from('﻿', 'utf8'), Buffer.from(lines.join('\r\n') + '\r\n', 'utf8')]);
}

/** CSV + PDFs of the period's documents + expense scans, within the size limits. */
export async function periodZip(v: VendorRow, period: string, data: Awaited<ReturnType<typeof loadPeriod>>, log?: FastifyBaseLogger) {
  const entries: ZipEntry[] = [{ name: `סיכום ${periodLabel(period)}.csv`, data: periodCsv(v, period, data) }];
  let size = entries[0]!.data.length;
  let skipped = 0;
  for (const d of data.docs.slice(0, MAX_PDFS)) {
    try {
      const pdf = await documentPdf(d, v, log);
      if (size + pdf.length > MAX_ZIP_BYTES) {
        skipped++;
        continue;
      }
      size += pdf.length;
      const name = pdfFileNames(d).utf8;
      entries.push({ name: `${dots(d.issuedOn)} ${d.cancelledAt ? '(מבוטל) ' : ''}${name}`, data: pdf, date: d.createdAt });
    } catch (err) {
      log?.warn({ err, documentId: d.id }, 'export: PDF failed');
      skipped++;
    }
  }
  skipped += Math.max(0, data.docs.length - MAX_PDFS);
  for (const e of data.expenses) {
    if (!e.receiptUrl) continue;
    const scan = await fetchScan(v, e.receiptUrl);
    if (!scan || size + scan.data.length > MAX_ZIP_BYTES) {
      skipped++;
      continue;
    }
    size += scan.data.length;
    entries.push({ name: `הוצאה ${dots(e.spentOn)} - ${e.title.slice(0, 60)}.${scan.ext}`, data: scan.data, date: e.createdAt });
  }
  return { zip: zip(entries), files: entries.length, skipped };
}

/** Emails the period's summary (CSV + ZIP) to the accountant (copy to the vendor) or the vendor. */
export async function sendPeriodExport(vendorId: string, period: string, target: 'accountant' | 'vendor', log: FastifyBaseLogger): Promise<boolean> {
  try {
    const [v] = await db.select().from(vendor).where(eq(vendor.id, vendorId));
    if (!v) return false;
    const r = recipients(v, await accountEmailOf(v), target);
    if (!r) return false;
    const data = await loadPeriod(v.id, period);
    const { zip: zipped, skipped } = await periodZip(v, period, data, log);
    const label = periodLabel(period);
    const who = vendorLabel(v, r.vendorEmail);
    const { html, text } = emailBodies({
      title: `סיכום ${label} · ${v.businessName}`,
      intro: r.toAccountant
        ? ['שלום,', `${who} שולח/ת את המסמכים וההוצאות של ${label}, מתוך SOON.`]
        : [`הסיכום של ${label}, לתיק שלכם.`],
      rows: [
        ['קבלות', `${data.totals.receipts} · ${money(data.totals.income)}`],
        ['הוצאות', `${data.expenses.length} · ${money(data.totals.spent)}`],
        ['נטו', money(data.totals.net)],
        ...(data.totals.cancelled ? ([['מסמכים שבוטלו', String(data.totals.cancelled)]] as [string, string][]) : []),
      ],
      outro: [
        'מצורפים: קובץ CSV (נפתח ב־Excel) וקובץ ZIP עם כל המסמכים וצילומי הקבלות.',
        ...(skipped ? [`${skipped} קבצים לא נכנסו לקובץ בגלל הגודל. הקישורים אליהם מופיעים ב־CSV.`] : []),
      ],
      footer: footerFor(v),
    });
    return await sendMail(
      {
        to: r.to,
        cc: r.cc,
        replyTo: r.replyTo,
        subject: `סיכום ${label} · ${v.businessName}`,
        html,
        text,
        fromName: `${v.businessName} דרך SOON`,
        attachments: [
          { filename: `סיכום ${label}.csv`, content: periodCsv(v, period, data), contentType: 'text/csv; charset=utf-8' },
          { filename: `מסמכים ${label}.zip`, content: zipped, contentType: 'application/zip' },
        ],
      },
      log,
    );
  } catch (err) {
    log.error({ err, vendorId, period }, 'period export email failed');
    return false;
  }
}

