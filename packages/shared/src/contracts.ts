/**
 * Contracts and agreements (spec §12): vendor templates, a contract per client, sending for
 * signature in the app or by link, AI edits on request and a drawn signature.
 *
 * A document body is plain text. Lines that start with "# " / "## " are headings; an empty line
 * separates paragraphs. Fields are written as {{label}} (Hebrew label, e.g. {{שם הלקוח}}):
 * known labels are filled from the client card when a contract is made from a template, signer
 * fields are filled by the client at signing, and any other {{...}} is a blank the vendor must
 * fill before sending.
 */
import { z } from 'zod';

export const CONTRACT_STATUSES = ['draft', 'sent', 'signed', 'cancelled'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  draft: 'טיוטה',
  sent: 'ממתין לחתימה',
  signed: 'נחתם',
  cancelled: 'בוטל',
};

/** Fields the server fills from the client card, the business and the date. */
export const CONTRACT_FIELDS = [
  { key: 'client_name', label: 'שם הלקוח', group: 'client' },
  { key: 'client_phone', label: 'טלפון הלקוח', group: 'client' },
  { key: 'client_email', label: 'אימייל הלקוח', group: 'client' },
  { key: 'event_date', label: 'תאריך האירוע', group: 'event' },
  { key: 'event_location', label: 'מקום האירוע', group: 'event' },
  { key: 'guest_count', label: 'מספר מוזמנים', group: 'event' },
  { key: 'package_name', label: 'החבילה', group: 'event' },
  { key: 'total_price', label: 'המחיר הכולל', group: 'money' },
  { key: 'deposit', label: 'מקדמה', group: 'money' },
  { key: 'balance', label: 'יתרה לתשלום', group: 'money' },
  { key: 'business_name', label: 'שם העסק', group: 'business' },
  { key: 'vendor_name', label: 'שם נותן השירות', group: 'business' },
  { key: 'business_id', label: 'ח.פ. / ע.מ.', group: 'business' },
  { key: 'business_address', label: 'כתובת העסק', group: 'business' },
  { key: 'business_phone', label: 'טלפון העסק', group: 'business' },
  { key: 'today', label: 'תאריך היום', group: 'business' },
] as const;
export type ContractFieldKey = (typeof CONTRACT_FIELDS)[number]['key'];

/** Fields only the client knows: left open in the contract and filled in at signing. */
export const SIGNER_FIELDS = [
  { key: 'client_id', label: 'ת.ז. הלקוח', placeholder: '9 ספרות', ltr: true },
  { key: 'client_address', label: 'כתובת הלקוח', placeholder: 'רחוב, מספר ועיר', ltr: false },
] as const;
export type SignerFieldKey = (typeof SIGNER_FIELDS)[number]['key'];

export const FIELD_GROUP_LABELS = {
  client: 'פרטי הלקוח',
  event: 'האירוע',
  money: 'תשלום',
  business: 'העסק',
  signer: 'ימולאו על ידי הלקוח בחתימה',
} as const;

const FIELD_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export const fieldToken = (label: string) => `{{${label}}}`;

/** Every {{label}} in a text, in order of first appearance. */
export function fieldsIn(body: string): string[] {
  const seen = new Set<string>();
  for (const m of body.matchAll(FIELD_RE)) seen.add(m[1]!);
  return [...seen];
}

const SIGNER_LABELS = new Set<string>(SIGNER_FIELDS.map((f) => f.label));
export const isSignerField = (label: string) => SIGNER_LABELS.has(label);

/** {{...}} the vendor must still fill before the contract can be sent. */
export function openBlanks(body: string): string[] {
  return fieldsIn(body).filter((l) => !isSignerField(l));
}

/** Replace {{label}} with values; labels without a value stay as they are. */
export function fillFields(body: string, values: Record<string, string | null | undefined>): string {
  return body.replace(FIELD_RE, (whole, label: string) => {
    const v = values[label.trim()];
    return v != null && v !== '' ? v : whole;
  });
}

/** Split text into plain and field parts (for highlighting blanks on screen). */
export function splitFields(text: string): { text: string; field: boolean }[] {
  const out: { text: string; field: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(FIELD_RE)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), field: false });
    out.push({ text: m[1]!, field: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), field: false });
  return out;
}

export type DocBlock = { kind: 'h1' | 'h2' | 'p'; text: string };

/** Body text → headings and paragraphs (line breaks inside a paragraph are kept). */
export function parseDocument(body: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  for (const raw of body.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^##\s+/.test(line)) {
      flush();
      blocks.push({ kind: 'h2', text: line.replace(/^##\s+/, '') });
    } else if (/^#\s+/.test(line)) {
      flush();
      blocks.push({ kind: 'h1', text: line.replace(/^#\s+/, '') });
    } else if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return blocks;
}

/** Israeli ID number check digit (pads to 9 digits). */
export function isValidIsraeliId(input: string): boolean {
  const digits = input.replace(/\D/g, '');
  if (digits.length < 5 || digits.length > 9 || /^0+$/.test(digits)) return false;
  const id = digits.padStart(9, '0');
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let n = Number(id[i]) * ((i % 2) + 1);
    if (n > 9) n -= 9;
    sum += n;
  }
  return sum % 10 === 0;
}

// ---------- signature ----------
/** A drawn signature: SVG path data in a width × height box. */
export const signatureSchema = z.object({
  width: z.number().positive().max(2000),
  height: z.number().positive().max(1000),
  paths: z.array(z.string().max(20_000).regex(/^[MLQCZ0-9.,\s-]+$/i)).min(1).max(60),
});
export type Signature = z.infer<typeof signatureSchema>;

// ---------- DTOs ----------
export type ContractTemplateDTO = { id: string; name: string; body: string; updatedAt: string };

export type ContractListItem = {
  id: string;
  title: string;
  status: ContractStatus;
  clientName: string;
  eventDate: string | null;
  leadId: string | null;
  createdAt: string;
  sentAt: string | null;
  signedAt: string | null;
};

export type ContractDTO = ContractListItem & {
  body: string;
  templateId: string | null;
  weddingId: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  /** Public signing link token (set while sent / signed). */
  token: string | null;
  viewedAt: string | null;
  cancelledAt: string | null;
  vendorSignature: Signature | null;
  signer: SignerDTO | null;
};

export type SignerDTO = {
  name: string;
  idNumber: string | null;
  signature: Signature;
  signedAt: string;
  ip: string | null;
  hash: string;
};

/** What the client sees on the signing page. */
export type PublicContractDTO = {
  title: string;
  status: ContractStatus;
  body: string;
  clientName: string;
  vendor: { businessName: string; logoUrl: string | null; slug: string; phone: string | null };
  vendorSignature: Signature | null;
  signerFields: { label: string; placeholder: string; ltr: boolean }[];
  sentAt: string | null;
  signer: Omit<SignerDTO, 'ip'> | null;
  /** The viewer is the vendor who sent it (no signing; shows status). */
  isVendor: boolean;
};

export type CoupleContractItem = {
  token: string;
  title: string;
  status: ContractStatus;
  vendorName: string;
  vendorLogoUrl: string | null;
  sentAt: string | null;
  signedAt: string | null;
};

export type AiEditProposal = {
  body: string;
  summary: string;
  changes: { before: string; after: string; note: string }[];
  /** Things the AI needs the vendor to clarify (it did not guess). */
  questions: string[];
  /** Requested changes the AI could not place in the text. */
  failed: number;
};

// ---------- inputs ----------
const body = z.string().max(60_000);
export const contractTemplateInputSchema = z.object({ name: z.string().trim().min(1).max(120), body: body });
export const contractCreateSchema = z.object({
  leadId: z.uuid().nullable().optional(),
  templateId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  /** Client details when there is no lead. */
  clientName: z.string().trim().min(1).max(160).optional(),
  /** Index in STARTER_TEMPLATES (when no templateId). */
  starter: z.number().int().min(0).max(9).optional(),
});
export const contractUpdateSchema = z.object({ title: z.string().trim().min(1).max(160).optional(), body: body.optional() });
export const contractSendSchema = z.object({ vendorSignature: signatureSchema.nullable().optional(), saveSignature: z.boolean().optional() });
export const contractSignSchema = z.object({
  name: z.string().trim().min(2).max(120),
  fields: z.record(z.string(), z.string().trim().max(200)).default({}),
  signature: signatureSchema,
  agree: z.literal(true),
});
export const aiEditSchema = z.object({ body: body.min(1), instruction: z.string().trim().min(2).max(2000) });
export const aiDraftSchema = z.object({ description: z.string().trim().min(5).max(2000) });
export const aiImportSchema = z.object({
  mediaType: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  /** Base64 file content (no data: prefix). ~8 MB file max. */
  data: z.string().min(10).max(11_500_000),
});

export const LEGAL_DISCLAIMER =
  'הכלי עוזר לנסח ולשלוח מסמכים, ואינו תחליף לייעוץ משפטי. מומלץ שעורך דין יעבור על התבנית שלכם. החתימה באפליקציה מתועדת (שם, ת.ז., זמן וכתובת IP), אך אינה חתימה אלקטרונית מאושרת.';

// ---------- starter templates ----------
export const STARTER_TEMPLATES: { name: string; body: string }[] = [
  {
    name: 'הסכם למתן שירותים לאירוע',
    body: `# הסכם למתן שירותים לאירוע

נערך ונחתם ביום {{תאריך היום}}

## בין
{{שם העסק}}, ח.פ. / ע.מ. {{ח.פ. / ע.מ.}}, כתובת: {{כתובת העסק}}, טלפון: {{טלפון העסק}}
(להלן: "נותן השירות")

## לבין
{{שם הלקוח}}, ת.ז. {{ת.ז. הלקוח}}, כתובת: {{כתובת הלקוח}}, טלפון: {{טלפון הלקוח}}
(להלן: "הלקוח")

## 1. השירות
1.1 נותן השירות יספק ללקוח את השירות: {{החבילה}}, באירוע שייערך ביום {{תאריך האירוע}} ב{{מקום האירוע}}, לכ־{{מספר מוזמנים}} מוזמנים.
1.2 פירוט השירות והחבילה כפי שסוכם בין הצדדים מהווה חלק בלתי נפרד מהסכם זה.

## 2. התמורה ותנאי התשלום
2.1 התמורה הכוללת עבור השירות היא {{המחיר הכולל}}.
2.2 עם חתימת ההסכם ישלם הלקוח מקדמה בסך {{מקדמה}}. תשלום המקדמה מבטיח את שריון התאריך.
2.3 היתרה בסך {{יתרה לתשלום}} תשולם עד יום האירוע.
2.4 המחירים כוללים מע"מ כחוק, אלא אם נכתב אחרת.

## 3. ביטול ושינוי מועד
3.1 ביטול עד 90 יום לפני מועד האירוע: המקדמה תוחזר בניכוי דמי טיפול של 10%.
3.2 ביטול בתוך 90 יום לפני האירוע: המקדמה לא תוחזר.
3.3 ביטול בתוך 30 יום לפני האירוע: הלקוח ישלם 50% מהתמורה הכוללת.
3.4 שינוי מועד האירוע ייעשה בתיאום ובכפוף לזמינות נותן השירות.

## 4. התחייבויות הצדדים
4.1 נותן השירות יגיע במועד ויספק את השירות במקצועיות ובהתאם לפירוט שסוכם.
4.2 הלקוח יאפשר לנותן השירות גישה למקום האירוע ויספק את התנאים הנדרשים למתן השירות.
4.3 נבצר מנותן השירות להגיע מסיבה שאינה בשליטתו, ידאג למחליף בעל רמה מקצועית דומה בתיאום עם הלקוח, או ישיב את כל הסכומים ששולמו.

## 5. כללי
5.1 כל שינוי בהסכם זה ייעשה בכתב ובהסכמת שני הצדדים.
5.2 על הסכם זה יחולו דיני מדינת ישראל.

ולראיה באו הצדדים על החתום.`,
  },
  {
    name: 'אישור הזמנה ומקדמה',
    body: `# אישור הזמנה ותשלום מקדמה

תאריך: {{תאריך היום}}

{{שם העסק}} מאשר/ת בזאת את הזמנת השירות על ידי {{שם הלקוח}}, ת.ז. {{ת.ז. הלקוח}}.

## פרטי ההזמנה
תאריך האירוע: {{תאריך האירוע}}
מקום האירוע: {{מקום האירוע}}
השירות: {{החבילה}}
מחיר כולל: {{המחיר הכולל}}
מקדמה: {{מקדמה}}
יתרה לתשלום: {{יתרה לתשלום}}

## תנאים
1. התאריך משוריין עבור הלקוח עם קבלת המקדמה.
2. ביטול ההזמנה עד 60 יום לפני האירוע: המקדמה תוחזר במלואה. לאחר מכן המקדמה לא תוחזר.
3. היתרה תשולם עד יום האירוע.

בחתימתו מאשר הלקוח שקרא את הפרטים והוא מסכים להם.`,
  },
];
