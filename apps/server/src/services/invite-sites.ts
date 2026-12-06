/**
 * Premium animated invitation sites (/s/<slug>): template files, the data injection, Open Graph
 * tags, the demo couple, the price setting and the couple's preview token.
 * The contract with the template files is apps/server/invite-sites/README.md.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { eq } from 'drizzle-orm';

import { DEFAULT_PREMIUM_SITE_PRICE_AGOROT, EMPTY_SITE_DETAILS, PREMIUM_TEMPLATE_IDS, type PremiumTemplateId, type PublicSiteDTO } from '@soon/shared';

import { db } from '../db';
import { appSetting } from '../db/schema';
import { env, isDev } from '../env';

const PUBLIC_URL = env.BETTER_AUTH_URL.replace(/\/$/, '');

/** Template folders: apps/server/invite-sites (the server's working folder in dev and in Docker). */
const TEMPLATES_DIR = env.INVITE_SITES_DIR ?? path.resolve('invite-sites');

/** Folder names a URL may ask for. Folders starting with "_" (the test stub) are never offered to couples. */
const TEMPLATE_ID_RE = /^[a-z_][a-z0-9_-]{0,39}$/;

/** The exact text each template contains once; the server puts the data JSON in its place. */
export const DATA_MARKER = '/*__SOON_DATA__*/null';

// ---------- template files ----------
const cache = new Map<string, string | null>();

/** The template's HTML, or null if there is no such template. Cached in memory (re-read in development). */
export function templateHtml(id: string): string | null {
  if (!TEMPLATE_ID_RE.test(id)) return null;
  if (!isDev && cache.has(id)) return cache.get(id)!;
  const file = path.join(TEMPLATES_DIR, id, 'index.html');
  const html = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (html && !html.includes(DATA_MARKER)) console.warn(`[invite-sites] ${id}/index.html has no ${DATA_MARKER} marker`);
  cache.set(id, html);
  return html;
}

/** The couple-facing templates whose file exists (in the fixed gallery order). */
export function availableTemplates(): PremiumTemplateId[] {
  return PREMIUM_TEMPLATE_IDS.filter((id) => templateHtml(id) != null);
}

// ---------- the data ----------
export type SiteMode = 'live' | 'preview' | 'demo';

/** `window.__SOON__` (README "Data shape"). */
export type InviteSiteData = {
  mode: SiteMode;
  slug: string;
  partner1Name: string;
  partner2Name: string;
  weddingDate: string | null;
  venueName: string | null;
  coverUrl: string | null;
  story: string | null;
  details: PublicSiteDTO['details'];
  invitation: PublicSiteDTO['invitation'];
  rsvpEnabled: boolean;
  giftsEnabled: boolean;
};

export const siteData = (s: PublicSiteDTO, mode: SiteMode): InviteSiteData => ({
  mode,
  slug: s.slug,
  partner1Name: s.partner1Name,
  partner2Name: s.partner2Name,
  weddingDate: s.weddingDate,
  venueName: s.venueName,
  coverUrl: s.coverUrl,
  story: s.story,
  details: s.details,
  invitation: s.invitation,
  rsvpEnabled: s.rsvpEnabled,
  giftsEnabled: s.giftsEnabled,
});

/** JSON that is safe inside an inline <script>: no "</script>", "<!--", HTML entities or JS line breaks. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A wedding photo for link previews when the couple has no cover photo. */
const FALLBACK_IMAGE = 'https://images.unsplash.com/photo-1519741497674-611481863552?w=1200&h=630&q=75&auto=format&fit=crop';

const hebrewDate = (iso: string) =>
  new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${iso}T12:00:00Z`),
  );

/** Open Graph / Twitter tags for the WhatsApp (and other) link preview. */
function metaTags(d: InviteSiteData, url: string): { title: string; tags: string } {
  const names = `${d.partner1Name} ו${d.partner2Name}`;
  const title = `${names} מתחתנים`;
  const description = [d.weddingDate ? hebrewDate(d.weddingDate) : null, d.venueName].filter(Boolean).join(' · ') || 'הזמנה לחתונה';
  const image = d.coverUrl && /^https?:\/\//.test(d.coverUrl) ? d.coverUrl : FALLBACK_IMAGE;
  const m = (attr: 'property' | 'name', key: string, value: string) => `<meta ${attr}="${key}" content="${escAttr(value)}">`;
  const tags = [
    m('name', 'description', description),
    m('name', 'robots', 'noindex, nofollow'),
    m('property', 'og:type', 'website'),
    m('property', 'og:site_name', 'SOON'),
    m('property', 'og:locale', 'he_IL'),
    m('property', 'og:title', title),
    m('property', 'og:description', description),
    m('property', 'og:url', url),
    m('property', 'og:image', image),
    m('property', 'og:image:alt', names),
    m('name', 'twitter:card', 'summary_large_image'),
    m('name', 'twitter:title', title),
    m('name', 'twitter:description', description),
    m('name', 'twitter:image', image),
  ].join('\n');
  return { title, tags };
}

/** The page: the template with the data in place of the marker, and the server's <title> and meta tags in <head>. */
export function renderInviteSite(html: string, d: InviteSiteData, urlPath: string): string {
  const { title, tags } = metaTags(d, `${PUBLIC_URL}${urlPath}`);
  const titleTag = `<title>${escAttr(title)}</title>`;
  let out = /<title>[\s\S]*?<\/title>/i.test(html) ? html.replace(/<title>[\s\S]*?<\/title>/i, () => titleTag) : html;
  const head = `\n${/<title>/i.test(out) ? '' : `${titleTag}\n`}${tags}\n`;
  // Early in <head> (after the charset): link-preview crawlers read only the start of a page,
  // and a template may have a lot of inline CSS.
  const anchor = /<meta\s+charset[^>]*>/i.exec(out) ?? /<head[^>]*>/i.exec(out);
  const cut = anchor ? anchor.index + anchor[0].length : 0;
  out = `${out.slice(0, cut)}${head}${out.slice(cut)}`;

  const json = scriptJson(d);
  const at = out.indexOf(DATA_MARKER);
  if (at >= 0) return `${out.slice(0, at)}${json}${out.slice(at + DATA_MARKER.length)}`;
  // No marker (a broken template): define the data before the template's own scripts anyway.
  const script = `<script>window.__SOON__ = ${json};</script>`;
  const h = out.search(/<\/head>/i);
  return h >= 0 ? `${out.slice(0, h)}${script}${out.slice(h)}` : `${script}${out}`;
}

/** A small Hebrew page for a missing site or template. */
export const notFoundPage = () =>
  '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="robots" content="noindex"><title>האתר לא נמצא · SOON</title>' +
  '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FBF7F1;color:#2B1E1C;' +
  'font-family:system-ui,-apple-system,"Segoe UI",Arial,sans-serif;text-align:center}.c{max-width:360px;padding:32px}a{color:#6E1E3A}</style></head>' +
  '<body><div class="c"><h2>האתר לא נמצא</h2><p>בדקו את הקישור שקיבלתם.</p><p><a href="https://lovesoon.online">SOON</a></p></div></body></html>';

// ---------- the demo couple (/s/demo/<templateId>) ----------
/** A wedding date about four months ahead, so the countdown always runs. */
function demoDate(): string {
  const d = new Date(Date.now() + 120 * 86_400_000);
  // Thursday, a popular wedding day.
  d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

export function demoData(): InviteSiteData {
  return {
    mode: 'demo',
    slug: 'demo',
    partner1Name: 'נועה',
    partner2Name: 'איתי',
    weddingDate: demoDate(),
    venueName: "גן האירועים 'השקמה'",
    coverUrl: 'https://images.unsplash.com/photo-1519741497674-611481863552?w=1600&q=75&auto=format&fit=crop',
    story:
      'נפגשנו לפני שש שנים בחתונה של חברים משותפים, ליד שולחן הקינוחים.\n' +
      'מאז עברנו שלוש דירות, גידלנו כלבה אחת ועשרות עציצים, וטיילנו מהגליל ועד פטגוניה.\n' +
      'עכשיו אנחנו רוצים לחגוג איתכם את הפרק הבא.',
    details: {
      ...EMPTY_SITE_DETAILS,
      schedule: [
        { time: '19:00', label: 'קבלת פנים' },
        { time: '20:30', label: 'חופה' },
        { time: '21:15', label: 'ארוחה וריקודים' },
      ],
      venueAddress: 'דרך השקמה 4, רעננה',
      dressCode: 'חגיגי ונוח, בגוונים בהירים',
      parking: 'חניה חינם בכניסה למתחם',
      shuttles: 'הסעה יוצאת מתחנת רכבת סבידור מרכז ב־18:15',
      kids: null,
      food: 'כשר, עם מנות טבעוניות',
      accessibility: 'המקום נגיש לכיסאות גלגלים',
    },
    invitation: {
      opening: 'בשמחה ובאהבה',
      body: 'אנחנו מתרגשים להזמין אתכם לחגוג איתנו את יום חתונתנו',
      closing: 'נשמח לראותכם, נועה ואיתי',
    },
    rsvpEnabled: true,
    giftsEnabled: true,
  };
}

// ---------- price (admin setting) ----------
export const PREMIUM_PRICE_KEY = 'premiumSitePriceAgorot';

export async function premiumSitePriceAgorot(): Promise<number> {
  const [row] = await db.select({ v: appSetting.value }).from(appSetting).where(eq(appSetting.key, PREMIUM_PRICE_KEY));
  const n = Number(row?.v);
  return Number.isInteger(n) && n >= 100 ? n : DEFAULT_PREMIUM_SITE_PRICE_AGOROT;
}

// ---------- the couple's preview token (no web session, e.g. the native app) ----------
const TOKEN_DAYS = 7;
const tokenSig = (weddingId: string, exp: number) =>
  createHmac('sha256', env.BETTER_AUTH_SECRET).update(`soon-site-preview:${weddingId}:${exp}`).digest('base64url').slice(0, 32);

export function previewToken(weddingId: string): string {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86_400;
  return `${exp}.${tokenSig(weddingId, exp)}`;
}

export function verifyPreviewToken(weddingId: string, token: string | undefined): boolean {
  const [expText, sig] = (token ?? '').split('.');
  const exp = Number(expText);
  if (!sig || !Number.isInteger(exp) || exp < Date.now() / 1000) return false;
  const a = Buffer.from(tokenSig(weddingId, exp));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
