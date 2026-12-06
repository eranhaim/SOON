/**
 * Premium animated invitation site (/s/<slug>): a couple pays once and can then switch freely
 * between the templates. The templates live in apps/server/invite-sites/<id>/index.html.
 */
import { z } from 'zod';

export const PREMIUM_TEMPLATE_IDS = ['bloom', 'noir', 'mediterranean', 'editorial'] as const;
export type PremiumTemplateId = (typeof PREMIUM_TEMPLATE_IDS)[number];

export const isPremiumTemplateId = (s: unknown): s is PremiumTemplateId => PREMIUM_TEMPLATE_IDS.includes(s as PremiumTemplateId);

/** Gallery texts and colors (the app draws a styled card for each template). */
export const PREMIUM_TEMPLATES: {
  id: PremiumTemplateId;
  name: string;
  description: string;
  /** Card background gradient (top to bottom) and text / detail colors. */
  colors: [string, string];
  ink: string;
  accent: string;
}[] = [
  { id: 'bloom', name: 'פריחה', description: 'פרחים נפתחים בגלילה, צבעי פסטל ואווירה רומנטית', colors: ['#FBEFEF', '#F1D9DC'], ink: '#5A2E3A', accent: '#C27C8A' },
  { id: 'noir', name: 'נואר', description: 'שחור וזהב, תאורה דרמטית ותנועה קולנועית', colors: ['#1B1615', '#0D0B0A'], ink: '#F3E7CF', accent: '#C9A45C' },
  { id: 'mediterranean', name: 'ים תיכון', description: 'כחול ים, אור שמש וענפי זית', colors: ['#EAF3F7', '#C9DFEA'], ink: '#173B57', accent: '#C98A3B' },
  { id: 'editorial', name: 'מגזין', description: 'טיפוגרפיה גדולה ועימוד של מגזין אופנה', colors: ['#F7F4EE', '#E9E3D8'], ink: '#151313', accent: '#B23A2B' },
];

export const premiumTemplateName = (id: string | null | undefined) => PREMIUM_TEMPLATES.find((t) => t.id === id)?.name ?? null;

/** Default price of the animated site: ₪249. Admins change it in the settings. */
export const DEFAULT_PREMIUM_SITE_PRICE_AGOROT = 249_00;

/** The couple's animated site: purchase state, the chosen template and the price. */
export type PremiumSiteDTO = {
  purchased: boolean;
  /** The template guests see (after purchase). */
  templateId: PremiumTemplateId | null;
  priceAgorot: number;
  slug: string;
  published: boolean;
  /** Templates whose file exists on the server (the gallery shows only these as ready). */
  availableTemplates: PremiumTemplateId[];
  /** Recent purchase attempts (newest first), to show the result after the payment page. */
  purchases: { id: string; status: 'pending' | 'paid' | 'failed'; amountAgorot: number; createdAt: string; paidAt: string | null }[];
  paymentsAvailable: boolean;
  /** false = test mode (no real money moves). */
  paymentsLive: boolean;
  /** Lets the couple open /s/<slug>?preview=<id>&t=<token> without the web session cookie (native app). */
  previewToken: string;
};

export const premiumSiteUpdateSchema = z.object({ templateId: z.enum(PREMIUM_TEMPLATE_IDS) });
export const premiumCheckoutSchema = z.object({ templateId: z.enum(PREMIUM_TEMPLATE_IDS).optional() });

/** Admin: animated-site sales (income). */
export type AdminPremiumSalesDTO = {
  totalAgorot: number;
  count: number;
  sales: { id: string; weddingId: string; names: string; amountAgorot: number; templateId: string | null; paidAt: string }[];
};
