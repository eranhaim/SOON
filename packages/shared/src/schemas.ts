import { z } from 'zod';

import { CUSTOM_CATEGORY_MAX, CUSTOM_CATEGORY_MIN, OTHER_CATEGORY, VENDOR_BUSINESS_CATEGORIES, VENDOR_CATEGORIES } from './categories';
import { todayIso } from './dates';
import { AVAILABILITY_STATUSES, CALENDAR_ENTRY_KINDS, GUEST_SIDES, LEAD_STATUSES, RSVP_STATUSES, WEDDING_EVENT_KINDS } from './enums';
import { HANDLE_RE, HANDLE_RULES_HE, normalizeHandle } from './handle';
import { BUDGET_CATEGORY_KEYS } from './planning';
import { REGION_SLUGS } from './regions';

/**
 * Money is always stored and sent as integer agorot (1 ₪ = 100 agorot) to avoid
 * floating-point errors. Convert to shekels only for display.
 */
export const agorot = z.number().int().nonnegative().max(2_000_000_000, 'הסכום גדול מדי');

const categorySlug = z.enum(VENDOR_CATEGORIES.map((c) => c.slug) as [string, ...string[]]);
/** A vendor's own business field: any category, or "other" with the field in their own words. */
const vendorCategorySlug = z.enum(VENDOR_BUSINESS_CATEGORIES.map((c) => c.slug) as [string, ...string[]]);
export const customCategorySchema = z
  .string()
  .trim()
  .min(CUSTOM_CATEGORY_MIN, `כתבו את התחום (לפחות ${CUSTOM_CATEGORY_MIN} תווים)`)
  .max(CUSTOM_CATEGORY_MAX, `עד ${CUSTOM_CATEGORY_MAX} תווים`);
/** "אחר" needs the field in the vendor's own words. */
const otherNeedsText = (v: { category?: string; customCategory?: string | null }) =>
  v.category !== OTHER_CATEGORY || Boolean(v.customCategory?.trim());
const otherNeedsTextMsg = { message: 'כתבו מה התחום שלכם', path: ['customCategory'] };
const region = z.enum(REGION_SLUGS);
/** A real calendar day as YYYY-MM-DD (rejects 2026-02-31 and the like). */
export const isoDateSchema = z.iso.date({ error: 'תאריך לא תקין' });
const isoDate = isoDateSchema;
/** For query strings and other unchecked input: true for a real YYYY-MM-DD day. */
export const isIsoDate = (v: unknown): v is string => isoDateSchema.safeParse(v).success;

/** 24-hour time, HH:MM (00:00–23:59). */
export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const hhmmSchema = z.string().regex(HHMM_RE, 'שעה לא תקינה');

/** Only http(s) links (z.url() alone also accepts javascript: and data: URLs). */
export const httpUrl = z.url({ protocol: /^https?$/, error: 'קישור לא תקין' });

/** Israeli phone: +972 or 0, then 8–9 digits. Spaces, dashes and parentheses are ignored. */
const PHONE_RE = /^(\+972|0)\d{8,9}$/;
const PHONE_MSG = 'מספר הטלפון לא תקין';
export const isValidPhone = (v: string) => PHONE_RE.test(v.replace(/[\s\-()]/g, ''));
/** Stored trimmed, as entered. */
export const phoneSchema = z.string().trim().max(20).refine(isValidPhone, PHONE_MSG);
const phone = phoneSchema;
/** Optional phone: '' and null both mean "none" (stored as null). */
export const nullablePhoneSchema = z
  .string()
  .trim()
  .max(20)
  .refine((v) => v === '' || isValidPhone(v), PHONE_MSG)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));
/**
 * Optional phone of a third party (guest, CRM client): any real number, Israeli or foreign
 * (7–15 digits, optional +). Guest lists are imported from contacts, so the strict rule would
 * refuse valid foreign numbers and block edits of older rows.
 */
const ANY_PHONE_RE = /^\+?\d{7,15}$/;
export const nullableAnyPhoneSchema = z
  .string()
  .trim()
  .max(20)
  .refine((v) => v === '' || ANY_PHONE_RE.test(v.replace(/[\s\-().]/g, '')), PHONE_MSG)
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));
const coupleHandle = z
  .string()
  .transform(normalizeHandle)
  .pipe(z.string().regex(HANDLE_RE, HANDLE_RULES_HE));

/** Couple onboarding (spec §3). Everything but names is optional — "complete later". */
export const coupleOnboardingSchema = z.object({
  partner1Name: z.string().trim().min(1).max(80),
  partner2Name: z.string().trim().min(1).max(80),
  phone: phone.optional(),
  weddingDate: isoDate.refine((d) => d >= todayIso(), 'תאריך החתונה כבר עבר').optional(),
  region: region.optional(),
  venueName: z.string().trim().max(120).optional(),
  budgetTotal: agorot.optional(),
  closedCategories: z.array(categorySlug).default([]),
  neededCategories: z.array(categorySlug).default([]),
});
export type CoupleOnboarding = z.infer<typeof coupleOnboardingSchema>;

const priceRangeOk = (v: { priceFrom?: number | null; priceTo?: number | null }) =>
  v.priceFrom == null || v.priceTo == null || v.priceFrom <= v.priceTo;
const priceRangeMsg = { message: 'מחיר ההתחלה גבוה ממחיר הסיום', path: ['priceTo'] };

/** Vendor onboarding (3 steps) — the minimum to create a storefront. */
export const vendorOnboardingSchema = z
  .object({
    businessName: z.string().trim().min(2).max(100),
    /** First name of the person behind the business. */
    firstName: z.string().trim().min(2, 'נא לכתוב שם פרטי').max(40),
    category: vendorCategorySlug,
    /** Required when category is "other". */
    customCategory: customCategorySchema.optional(),
    phone,
    regions: z.array(region).min(1),
    /** Plan chosen at sign-up; it is free for the first month. */
    plan: z.enum(['basic', 'pro', 'premium']).default('basic'),
    about: z.string().trim().max(2000).optional(),
    priceFrom: agorot.optional(),
    priceTo: agorot.optional(),
  })
  .refine(priceRangeOk, priceRangeMsg)
  .refine(otherNeedsText, otherNeedsTextMsg);
export type VendorOnboarding = z.infer<typeof vendorOnboardingSchema>;

/** "Help me write" the About text (works before the business exists, in sign-up). */
export const ABOUT_TONES = ['warm', 'pro', 'light'] as const;
export type AboutTone = (typeof ABOUT_TONES)[number];
export const aboutDraftSchema = z.object({
  businessName: z.string().trim().min(2).max(100),
  category: vendorCategorySlug,
  customCategory: customCategorySchema.nullable().optional(),
  regions: z.array(region).max(20).default([]),
  /** The vendor's own words (or a draft they want rewritten). */
  notes: z.string().trim().max(4000).default(''),
  tone: z.enum(ABOUT_TONES).default('warm'),
  /** "נוסח אחר": the text they already got, so the new one does not repeat it. */
  previous: z.string().trim().max(4000).optional(),
});
export type AboutDraftInput = z.input<typeof aboutDraftSchema>;

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const optionalUrl = z
  .union([httpUrl, z.literal('')])
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));

/** Partial update of the vendor's own storefront. `null` clears a field. */
export const vendorProfileUpdateSchema = z
  .object({
    businessName: z.string().trim().min(2).max(100).optional(),
    contactFirstName: optionalText(40),
    category: vendorCategorySlug.optional(),
    /** The field in the vendor's own words; required (here or already saved) when category is "other". */
    customCategory: customCategorySchema.nullable().optional(),
    about: optionalText(4000),
    phone: phone.nullable().optional(),
    email: z.email().nullable().optional(),
    websiteUrl: optionalUrl,
    instagramUrl: optionalUrl,
    priceFrom: agorot.nullable().optional(),
    priceTo: agorot.nullable().optional(),
    cancellationPolicy: optionalText(4000),
    regions: z.array(region).min(1).optional(),
    /** Must be a URL previously issued by POST /api/uploads for this vendor. */
    coverUrl: z.string().nullable().optional(),
    logoUrl: z.string().nullable().optional(),
  })
  .refine(priceRangeOk, priceRangeMsg)
  .refine((v) => v.category !== OTHER_CATEGORY || v.customCategory !== null, otherNeedsTextMsg);
export type VendorProfileUpdate = z.infer<typeof vendorProfileUpdateSchema>;

export const vendorPackageInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: optionalText(2000),
  priceAgorot: agorot.nullable().optional(),
  includes: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
});
export type VendorPackageInput = z.infer<typeof vendorPackageInputSchema>;

export const vendorFaqInputSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2000),
});
export type VendorFaqInput = z.infer<typeof vendorFaqInputSchema>;

/** Reorder any vendor list (media / packages / faqs): ids in their new order. */
export const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

export const addMediaSchema = z.object({
  url: z.string().min(1),
  caption: optionalText(300),
  kind: z.enum(['image', 'video']).optional(),
});
/** Edit one portfolio item: its caption, or a new (cropped) photo in its place. */
export const updateMediaSchema = z
  .object({
    caption: optionalText(300),
    /** Must be a URL previously issued by POST /api/uploads for this vendor. */
    url: z.string().min(1).optional(),
  })
  .refine((v) => v.caption !== undefined || v.url !== undefined, { message: 'Nothing to update' });

// ---------- admin ----------
export const adminRejectSchema = z.object({ reason: z.string().trim().min(5, 'נא לפרט סיבה').max(1000) });
/** Disabling a vendor (hidden from couples); the reason is optional. */
export const adminSuspendSchema = z.object({ reason: z.string().trim().max(1000).optional() });

// ---------- uploads ----------
export const UPLOAD_PURPOSES = [
  'vendor-cover',
  'vendor-logo',
  'vendor-gallery',
  'vendor-video',
  'vendor-receipt',
  /** Couple uploads (stored under the wedding). */
  'wedding-cover',
  'wedding-image',
  /** Admin uploads (invitation template backgrounds). */
  'admin-template',
] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];
export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/quicktime'] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

/** Which file types each upload purpose accepts, and how big. */
export const UPLOAD_RULES: Record<UploadPurpose, { types: readonly string[]; maxBytes: number }> = {
  'vendor-cover': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
  'vendor-logo': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
  'vendor-gallery': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
  'vendor-video': { types: VIDEO_CONTENT_TYPES, maxBytes: MAX_VIDEO_BYTES },
  'vendor-receipt': { types: [...IMAGE_CONTENT_TYPES, 'application/pdf'], maxBytes: MAX_IMAGE_BYTES },
  'wedding-cover': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
  'wedding-image': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
  'admin-template': { types: IMAGE_CONTENT_TYPES, maxBytes: MAX_IMAGE_BYTES },
};

export const uploadRequestSchema = z
  .object({
    purpose: z.enum(UPLOAD_PURPOSES),
    contentType: z.string().max(100),
    size: z.number().int().positive(),
  })
  .refine((v) => UPLOAD_RULES[v.purpose].types.includes(v.contentType), { message: 'סוג הקובץ לא נתמך', path: ['contentType'] })
  .refine((v) => v.size <= UPLOAD_RULES[v.purpose].maxBytes, { message: 'הקובץ גדול מדי', path: ['size'] });
export type UploadRequest = z.infer<typeof uploadRequestSchema>;
export type UploadTicket = { uploadUrl: string; publicUrl: string; headers: Record<string, string> };

const queryBool = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

/** Vendor search query (spec §5). */
export const vendorSearchSchema = z.object({
  category: categorySlug.optional(),
  region: region.optional(),
  date: isoDate.optional(),
  priceMin: z.coerce.number().int().nonnegative().max(2_000_000_000).optional(),
  priceMax: z.coerce.number().int().nonnegative().max(2_000_000_000).optional(),
  /** Query-string boolean. (z.coerce.boolean would turn the string "false" into true.) */
  onlyAvailable: queryBool,
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['relevance', 'popular', 'rating', 'price_asc', 'price_desc']).default('relevance'),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type VendorSearch = z.infer<typeof vendorSearchSchema>;

/** Partial wedding update from the couple's profile. `null` clears a field. */
export const weddingUpdateSchema = z.object({
  partner1Name: z.string().trim().min(1).max(80).optional(),
  partner2Name: z.string().trim().min(1).max(80).optional(),
  weddingDate: isoDate.nullable().optional(),
  region: region.nullable().optional(),
  venueName: z.string().trim().max(120).nullable().optional(),
  budgetTotal: agorot.nullable().optional(),
  /** Home screen background photo (https URL). */
  coverImageUrl: httpUrl.max(1000).nullable().optional(),
  /** The signed-in partner's own phone (vendors see it in chats for WhatsApp). */
  phone: phone.nullable().optional(),
  closedCategories: z.array(categorySlug).optional(),
  neededCategories: z.array(categorySlug).optional(),
  /** Public username vendors can look the couple up by. */
  handle: coupleHandle.optional(),
});
export type WeddingUpdate = z.infer<typeof weddingUpdateSchema>;

export const savedNoteSchema = z.object({ note: z.string().trim().max(1000).nullable() });

// ---------- couple planning (spec §7) ----------
const isoDateTime = z.iso.datetime({ offset: true });
const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

export const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  notes: nullableText(2000),
  dueDate: isoDate.nullable().optional(),
  remindAt: isoDateTime.nullable().optional(),
});
export const taskUpdateSchema = taskInputSchema.partial().extend({ done: z.boolean().optional() });
export type TaskInput = z.infer<typeof taskInputSchema>;

export const budgetItemInputSchema = z.object({
  category: z.enum(BUDGET_CATEGORY_KEYS),
  title: z.string().trim().min(1).max(120),
  vendorId: z.uuid().nullable().optional(),
  vendorName: nullableText(120),
  planned: agorot.nullable().optional(),
  actual: agorot.nullable().optional(),
  notes: nullableText(2000),
});
export const budgetItemUpdateSchema = budgetItemInputSchema.partial();
export type BudgetItemInput = z.infer<typeof budgetItemInputSchema>;

export const weddingPaymentInputSchema = z.object({
  budgetItemId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(120),
  amount: agorot,
  dueDate: isoDate.nullable().optional(),
  paid: z.boolean().optional(),
});
export const weddingPaymentUpdateSchema = weddingPaymentInputSchema.partial();

/**
 * Base fields carry no `.default()`: in zod 4 a default still fills a missing key after
 * `.partial()`, so a PATCH of one field would reset the others. Defaults go on the create schema only.
 */
const guestFields = {
  name: z.string().trim().min(1).max(120),
  side: z.enum(GUEST_SIDES),
  phone: nullableAnyPhoneSchema,
  rsvp: z.enum(RSVP_STATUSES),
  partySize: z.number().int().min(1).max(50),
  tableLabel: nullableText(40),
  notes: nullableText(1000),
};
export const guestInputSchema = z.object({
  ...guestFields,
  side: guestFields.side.default('shared'),
  rsvp: guestFields.rsvp.default('invited'),
  partySize: guestFields.partySize.default(1),
});
export const guestUpdateSchema = z.object(guestFields).partial();
/** Quick add: one guest per line. */
export const guestBulkSchema = z.object({
  names: z.array(z.string().trim().min(1).max(120)).min(1).max(500),
  side: z.enum(GUEST_SIDES).default('shared'),
});
export type GuestInput = z.infer<typeof guestInputSchema>;

export const weddingEventInputSchema = z
  .object({
    kind: z.enum(WEDDING_EVENT_KINDS).default('meeting'),
    title: z.string().trim().min(1).max(160),
    startsAt: isoDateTime,
    endsAt: isoDateTime.nullable().optional(),
    location: nullableText(200),
    vendorId: z.uuid().nullable().optional(),
    notes: nullableText(2000),
  })
  .refine((v) => !v.endsAt || v.endsAt > v.startsAt, { message: 'שעת הסיום לפני שעת ההתחלה', path: ['endsAt'] });
export const weddingEventUpdateSchema = z.object({
  kind: z.enum(WEDDING_EVENT_KINDS).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  startsAt: isoDateTime.optional(),
  endsAt: isoDateTime.nullable().optional(),
  location: nullableText(200),
  vendorId: z.uuid().nullable().optional(),
  notes: nullableText(2000),
});

// ---------- marketplace loop: inquiries, chat, CRM, calendar (spec §5, §8, §10, §11) ----------
export const INQUIRY_KINDS = ['message', 'quote', 'availability'] as const;
export const inquirySchema = z.object({
  kind: z.enum(INQUIRY_KINDS).default('message'),
  message: z.string().trim().min(1).max(2000),
  eventDate: isoDate.nullable().optional(),
  guestCount: z.number().int().min(1).max(5000).nullable().optional(),
  packageId: z.uuid().nullable().optional(),
});
export type InquiryInput = z.infer<typeof inquirySchema>;

export const messageSendSchema = z.object({ body: z.string().trim().min(1).max(4000) });

/** How a client paid. Keys match PAYMENT_METHODS (labels) in business.ts. */
export const PAYMENT_METHOD_KEYS = ['transfer', 'bit', 'paybox', 'credit', 'cash', 'check'] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHOD_KEYS);

/** Israeli ID (ת"ז) or company number (ח"פ): digits only, up to 9 (spaces and dashes are dropped). */
const clientIdNumber = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{0,9}$/, 'ת"ז / ח"פ: ספרות בלבד, עד 9'))
  .transform((v) => v || null)
  .nullable()
  .optional();

const leadFields = {
  clientName: z.string().trim().min(1).max(120),
  clientPhone: nullableAnyPhoneSchema,
  clientEmail: z.email().nullable().optional().or(z.literal('').transform(() => null)),
  clientAddress: nullableText(200),
  clientIdNumber,
  eventDate: isoDate.nullable().optional(),
  location: nullableText(200),
  guestCount: z.number().int().min(1).max(5000).nullable().optional(),
  quotedPrice: agorot.nullable().optional(),
  notes: nullableText(4000),
  nextAction: nullableText(200),
  nextActionAt: isoDateTime.nullable().optional(),
};
export const leadCreateSchema = z.object({
  ...leadFields,
  /** Pipeline stage to start in (default: new). */
  status: z.enum(LEAD_STATUSES).optional(),
  /** A deposit the client already paid: saved as a paid payment. */
  deposit: z
    .object({
      amount: agorot.min(1, 'סכום המקדמה חסר'),
      method: paymentMethodSchema.nullable().optional(),
      paidOn: isoDate.nullable().optional(),
    })
    .nullable()
    .optional(),
});
export const leadUpdateSchema = z.object({ ...leadFields, status: z.enum(LEAD_STATUSES) }).partial();
export type LeadCreate = z.infer<typeof leadCreateSchema>;

export const leadPaymentInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  amount: agorot,
  dueDate: isoDate.nullable().optional(),
  paid: z.boolean().optional(),
  /** The day the couple paid: marks the payment paid on that day (null: not paid yet). */
  paidOn: isoDate.nullable().optional(),
  method: paymentMethodSchema.nullable().optional(),
  note: nullableText(500),
});

/** The dashboard receipt reminder: "later" hides it for this client, "never" turns it off. */
export const receiptNudgeSchema = z.object({ action: z.enum(['later', 'never']) });
export const leadPaymentUpdateSchema = leadPaymentInputSchema.partial();

export const calendarEntryInputSchema = z
  .object({
    status: z.enum(AVAILABILITY_STATUSES),
    kind: z.enum(CALENDAR_ENTRY_KINDS).default('event'),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    title: nullableText(160),
    location: nullableText(200),
    note: nullableText(2000),
    leadId: z.uuid().nullable().optional(),
    /** A couple registered in SOON (picked by search); links/creates their lead too. */
    weddingId: z.uuid().nullable().optional(),
    deposit: agorot.nullable().optional(),
  })
  .refine((v) => v.endsAt > v.startsAt, { message: 'שעת הסיום לפני שעת ההתחלה', path: ['endsAt'] });
export const calendarEntryUpdateSchema = z.object({
  status: z.enum(AVAILABILITY_STATUSES).optional(),
  kind: z.enum(CALENDAR_ENTRY_KINDS).optional(),
  startsAt: isoDateTime.optional(),
  endsAt: isoDateTime.optional(),
  title: nullableText(160),
  location: nullableText(200),
  note: nullableText(2000),
  leadId: z.uuid().nullable().optional(),
  weddingId: z.uuid().nullable().optional(),
  deposit: agorot.nullable().optional(),
});

/** Vendor adds a registered couple as a client (lead) from the couple search. */
export const leadFromWeddingSchema = z.object({ weddingId: z.uuid() });

/** Vendor writes first to a couple found by their exact handle / ID (opens the thread + lead). */
export const coupleContactSchema = z.object({ weddingId: z.uuid(), message: z.string().trim().min(1).max(2000) });

// ---------- match calls ----------
export const callBookingSchema = z.object({ startsAt: isoDateTime, note: nullableText(500) });
export const callbackRequestSchema = z.object({ phone: nullablePhoneSchema, note: nullableText(500) });

// ---------- reviews (couples) ----------
const stars = z.number().int().min(1).max(5);
export const reviewInputSchema = z.object({
  rating: stars,
  ratingProfessionalism: stars.nullable().optional(),
  ratingService: stars.nullable().optional(),
  ratingAvailability: stars.nullable().optional(),
  ratingValue: stars.nullable().optional(),
  body: z.string().trim().min(10, 'כתבו לפחות כמה מילים').max(3000),
});
export type ReviewInput = z.infer<typeof reviewInputSchema>;
export const reviewReplySchema = z.object({ reply: z.string().trim().max(2000).nullable() });

// ---------- couples community ----------
export const communityProfileSchema = z.object({
  optIn: z.boolean(),
  bio: nullableText(200),
});
export const coupleMessageSchema = z.object({ body: z.string().trim().min(1).max(4000) });

// ---------- inspiration boards ----------
export const boardCreateSchema = z.object({ title: z.string().trim().min(1).max(60) });
export const boardItemCreateSchema = z.object({
  imageUrl: httpUrl.max(1000),
  vendorId: z.uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

// ---------- user reports and blocks (App Store 1.2) ----------
export const REPORT_REASONS = {
  spam: 'ספאם או פרסום',
  abuse: 'הטרדה או שפה פוגענית',
  fake: 'מידע כוזב או התחזות',
  inappropriate: 'תוכן לא הולם',
  other: 'סיבה אחרת',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export const reportSchema = z.object({
  kind: z.enum(['vendor_chat', 'couple_chat', 'review', 'vendor', 'couple']),
  targetId: z.uuid(),
  reason: z.enum(Object.keys(REPORT_REASONS) as [ReportReason, ...ReportReason[]]),
  details: z.string().trim().max(1000).optional(),
});
export type ReportInput = z.infer<typeof reportSchema>;

export const chatBlockSchema = z.object({ blocked: z.boolean() });

/**
 * Words that are never allowed in public text (reviews, replies, community profiles).
 * A short list of strong insults in Hebrew and English; reports and admins handle the rest.
 */
const BLOCKED_WORDS = [
  'זונה', 'שרמוטה', 'שרמוטות', 'בן זונה', 'כוס אמק', 'כוסאמק', 'כוס אמא שלך', 'מניאק', 'מניאקים', 'זין שלי',
  'אפס מאופס', 'חתיכת חרא', 'fuck', 'fucking', 'shit', 'bitch', 'cunt', 'whore', 'motherfucker',
];
const BLOCKED_RE = new RegExp(`(^|[^\\p{L}])(${BLOCKED_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=$|[^\\p{L}])`, 'iu');

/** True when the text holds a blocked word (whole words only, any case). */
export const hasBlockedWords = (text: string) => BLOCKED_RE.test(text);
export const BLOCKED_WORDS_ERROR = 'הטקסט כולל מילים פוגעניות. נסחו אותו מחדש, בבקשה.';
