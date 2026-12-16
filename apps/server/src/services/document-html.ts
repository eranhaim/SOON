/**
 * HTML for vendor documents: the A4 page (rendered to PDF and used for printing) and the
 * Hebrew RTL emails that carry them. All user text is escaped; fonts are inlined.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DOCUMENT_KINDS, PAYMENT_METHODS, type DocumentKind } from '@soon/shared';

export const esc = (s: string | null | undefined) =>
  (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ils2 = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 123450 → "1,234.50 ₪" (receipts always show agorot). */
export const money = (agorot: number) => ils2.format(agorot / 100);
/** "2026-12-16" → "16.12.2026". */
export const dots = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
export const docNumber = (n: number) => String(n).padStart(4, '0');
export const kindLabel = (k: string) => DOCUMENT_KINDS.find((d) => d.key === k)?.label ?? 'מסמך';
export const methodLabel = (m: string | null) => (m ? (PAYMENT_METHODS.find((p) => p.key === m)?.label ?? null) : null);
/** An instant → Israel date "16.12.2026". */
export const israelDots = (d: Date) => dots(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(d));

// ---------- fonts ----------
let fontCss: string | null = null;

function fontDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve('assets/fonts'), path.resolve(here, '../../assets/fonts'), path.resolve(here, '../assets/fonts')];
  return candidates.find((p) => existsSync(path.join(p, 'Heebo_400Regular.ttf'))) ?? null;
}

/** @font-face rules with the fonts inlined (the PDF page has no network). Cached. */
function fonts(): string {
  if (fontCss != null) return fontCss;
  const dir = fontDir();
  const face = (family: string, file: string, weight: number) => {
    if (!dir) return '';
    try {
      const b64 = readFileSync(path.join(dir, file)).toString('base64');
      return `@font-face{font-family:'${family}';src:url(data:font/ttf;base64,${b64}) format('truetype');font-weight:${weight};font-style:normal;}`;
    } catch {
      return '';
    }
  };
  fontCss = [
    face('Heebo', 'Heebo_400Regular.ttf', 400),
    face('Heebo', 'Heebo_500Medium.ttf', 500),
    face('Heebo', 'Heebo_700Bold.ttf', 700),
    face('Frank Ruhl Libre', 'FrankRuhlLibre_500Medium.ttf', 500),
  ].join('\n');
  return fontCss;
}

// ---------- the A4 document ----------
export type PrintableDocument = {
  kind: DocumentKind | string;
  number: number;
  issuedOn: string;
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  clientAddress: string | null;
  clientIdNumber: string | null;
  description: string;
  amountAgorot: number;
  paymentMethod: string | null;
  /** The day the linked payment came in (receipts), or null when unknown. */
  paidOn: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  issuer: {
    businessName: string;
    taxId: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    /** data: URI, or null. Never a remote URL (the renderer has no network). */
    logoDataUri: string | null;
  };
};

const C = { ink: '#2B1E1C', soft: '#6B5A55', muted: '#9A8A82', line: '#E6DACB', accent: '#6E1E3A', paper: '#FFFFFF', cream: '#FBF7F1', danger: '#B3261E' };

/** A complete A4 HTML page. The same page is used for the PDF and for printing. */
export function documentHtml(d: PrintableDocument): string {
  const kind = kindLabel(d.kind);
  const num = docNumber(d.number);
  const method = methodLabel(d.paymentMethod);
  const i = d.issuer;
  const issuerLines = [
    i.taxId ? `מס׳ עוסק / ח.פ. <span class="ltr">${esc(i.taxId)}</span>` : '',
    i.address ? esc(i.address) : '',
    [i.phone ? `<span class="ltr">${esc(i.phone)}</span>` : '', i.email ? `<span class="ltr">${esc(i.email)}</span>` : ''].filter(Boolean).join(' · '),
  ].filter(Boolean);
  const clientRows = [
    d.clientIdNumber ? ['ת.ז. / ח.פ.', `<span class="ltr">${esc(d.clientIdNumber)}</span>`] : null,
    d.clientPhone ? ['טלפון', `<span class="ltr">${esc(d.clientPhone)}</span>`] : null,
    d.clientEmail ? ['מייל', `<span class="ltr">${esc(d.clientEmail)}</span>`] : null,
    d.clientAddress ? ['כתובת', esc(d.clientAddress)] : null,
  ].filter((r): r is [string, string] => r != null);
  const cancelled = d.cancelledAt != null;

  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<title>${esc(`${kind} ${num} · ${i.businessName}`)}</title>
<style>
${fonts()}
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: ${C.paper}; }
body { font-family: 'Heebo', 'Noto Sans Hebrew', 'Arial Hebrew', Arial, sans-serif; color: ${C.ink}; direction: rtl; font-size: 13px; line-height: 1.55;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 210mm; min-height: 296mm; padding: 16mm 16mm 14mm; position: relative; display: flex; flex-direction: column; overflow: hidden; }
.ltr { direction: ltr; unicode-bidi: isolate; display: inline-block; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12mm; }
.biz { display: flex; gap: 5mm; align-items: flex-start; }
.logo { width: 20mm; height: 20mm; object-fit: contain; border-radius: 3mm; }
.biz-name { font-family: 'Frank Ruhl Libre', 'Heebo', serif; font-weight: 500; font-size: 24px; line-height: 1.2; margin: 0 0 2mm; }
.muted { color: ${C.soft}; font-size: 12px; }
.title { text-align: left; }
.kind { font-family: 'Frank Ruhl Libre', 'Heebo', serif; font-weight: 500; font-size: 30px; line-height: 1.1; color: ${C.accent}; margin: 0; }
.meta { margin-top: 2mm; font-size: 12.5px; color: ${C.soft}; }
.meta b { color: ${C.ink}; font-weight: 500; }
.rule { height: 2px; background: ${C.accent}; margin: 7mm 0 6mm; border-radius: 1px; }
.client { background: ${C.cream}; border-radius: 3mm; padding: 5mm 6mm; display: flex; gap: 10mm; justify-content: space-between; }
.eyebrow { font-size: 10.5px; letter-spacing: .08em; color: ${C.muted}; font-weight: 500; margin-bottom: 1mm; }
.client-name { font-size: 17px; font-weight: 500; }
.client dl { margin: 0; display: grid; grid-template-columns: auto auto; column-gap: 4mm; row-gap: 1mm; font-size: 12.5px; }
.client dt { color: ${C.muted}; }
.client dd { margin: 0; }
table { width: 100%; border-collapse: collapse; margin-top: 8mm; }
th { text-align: right; font-weight: 500; font-size: 11.5px; color: ${C.soft}; border-bottom: 1.5px solid ${C.ink}; padding: 2.5mm 2mm; }
td { padding: 4mm 2mm; border-bottom: 1px solid ${C.line}; vertical-align: top; font-size: 13.5px; }
.amount { text-align: left; white-space: nowrap; width: 40mm; }
.desc { white-space: pre-wrap; word-break: break-word; }
tr.total td { border-bottom: none; border-top: 1.5px solid ${C.ink}; font-weight: 700; font-size: 16px; padding-top: 4mm; }
.pay { margin-top: 6mm; display: flex; gap: 10mm; font-size: 13px; }
.pay span { color: ${C.soft}; }
.spacer { flex: 1; }
.foot { border-top: 1px solid ${C.line}; padding-top: 4mm; display: flex; justify-content: space-between; align-items: center; font-size: 10.5px; color: ${C.muted}; }
.brand { font-family: 'Frank Ruhl Libre', serif; letter-spacing: .3em; font-size: 12px; color: ${C.soft}; direction: ltr; }
.banner { margin-bottom: 6mm; border: 1.5px solid ${C.danger}; color: ${C.danger}; border-radius: 3mm; padding: 3mm 5mm; font-size: 13px; font-weight: 500; }
.watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.watermark span { transform: rotate(-28deg); font-size: 150px; font-weight: 700; color: ${C.danger}; opacity: .13; border: 10px solid ${C.danger}; border-radius: 10mm; padding: 0 12mm; line-height: 1.3; }
</style>
</head>
<body>
<div class="page">
${cancelled ? `<div class="watermark"><span>מבוטל</span></div>` : ''}
${
  cancelled
    ? `<div class="banner">המסמך בוטל בתאריך ${israelDots(d.cancelledAt!)}${d.cancelReason ? ` · סיבה: ${esc(d.cancelReason)}` : ''}. מספרו נשמר ואינו בשימוש חוזר.</div>`
    : ''
}
<div class="head">
  <div class="biz">
    ${i.logoDataUri ? `<img class="logo" src="${esc(i.logoDataUri)}" alt="">` : ''}
    <div>
      <h1 class="biz-name">${esc(i.businessName)}</h1>
      ${issuerLines.map((l) => `<div class="muted">${l}</div>`).join('\n      ')}
    </div>
  </div>
  <div class="title">
    <h2 class="kind">${esc(kind)}</h2>
    <div class="meta">מס׳ <b class="ltr">${num}</b></div>
    <div class="meta">תאריך <b class="ltr">${dots(d.issuedOn)}</b></div>
  </div>
</div>
<div class="rule"></div>
<div class="client">
  <div>
    <div class="eyebrow">לכבוד</div>
    <div class="client-name">${esc(d.clientName)}</div>
  </div>
  ${clientRows.length ? `<dl>${clientRows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}
</div>
<table>
  <thead><tr><th>תיאור</th><th class="amount">סכום</th></tr></thead>
  <tbody>
    <tr><td class="desc">${esc(d.description)}</td><td class="amount">${money(d.amountAgorot)}</td></tr>
    <tr class="total"><td>${d.kind === 'receipt' ? 'סה״כ התקבל' : 'סה״כ לתשלום'}</td><td class="amount">${money(d.amountAgorot)}</td></tr>
  </tbody>
</table>
${
  method || (d.kind === 'receipt' && d.paidOn)
    ? `<div class="pay">${method ? `<div><span>אמצעי תשלום:</span> ${esc(method)}</div>` : ''}${
        d.kind === 'receipt' && d.paidOn ? `<div><span>תאריך קבלת התשלום:</span> <span class="ltr">${israelDots(d.paidOn)}</span></div>` : ''
      }</div>`
    : ''
}
<div class="spacer"></div>
<div class="foot">
  <div>מסמך ממוחשב · הופק ב־${israelDots(d.createdAt)} באמצעות SOON</div>
  <div class="brand">SOON</div>
</div>
</div>
</body>
</html>`;
}

// ---------- email ----------
export type EmailParts = {
  /** Big heading line. */
  title: string;
  /** Paragraphs before the table (plain text, escaped here). */
  intro: string[];
  rows?: [string, string][];
  /** Paragraphs after the table. */
  outro?: string[];
  /** Optional button. */
  link?: { label: string; url: string };
  footer: string;
};

/** Hebrew RTL email (inline styles, table layout) and its plain-text twin. */
export function emailBodies(p: EmailParts): { html: string; text: string } {
  const para = (t: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:${C.ink};">${esc(t)}</p>`;
  const rows = (p.rows ?? [])
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;color:${C.soft};font-size:14px;border-bottom:1px solid ${C.line};width:40%;">${esc(k)}</td><td style="padding:8px 0;font-size:14px;color:${C.ink};border-bottom:1px solid ${C.line};font-weight:600;">${esc(v)}</td></tr>`,
    )
    .join('');
  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:${C.cream};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.cream};" dir="rtl">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid ${C.line};" dir="rtl">
<tr><td style="padding:28px 28px 8px;text-align:right;font-family:Arial,Helvetica,sans-serif;direction:rtl;">
<div style="font-size:12px;letter-spacing:4px;color:${C.muted};direction:ltr;text-align:right;">SOON</div>
<h1 style="margin:10px 0 16px;font-size:21px;line-height:1.35;color:${C.accent};font-weight:600;">${esc(p.title)}</h1>
${p.intro.map(para).join('\n')}
${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 16px;border-top:1px solid ${C.line};" dir="rtl">${rows}</table>` : ''}
${(p.outro ?? []).map(para).join('\n')}
${
  p.link
    ? `<p style="margin:8px 0 18px;"><a href="${esc(p.link.url)}" style="display:inline-block;background:${C.accent};color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:999px;font-size:14px;font-weight:600;">${esc(p.link.label)}</a></p>`
    : ''
}
</td></tr>
<tr><td style="padding:14px 28px 22px;border-top:1px solid ${C.line};font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:${C.muted};text-align:right;direction:rtl;">${esc(p.footer)}</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [
    p.title,
    '',
    ...p.intro,
    '',
    ...(p.rows ?? []).map(([k, v]) => `${k}: ${v}`),
    ...(p.outro?.length ? ['', ...p.outro] : []),
    ...(p.link ? ['', `${p.link.label}: ${p.link.url}`] : []),
    '',
    '—',
    p.footer,
  ].join('\n');
  return { html, text };
}
