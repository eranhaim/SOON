/**
 * Contracts and agreements (spec §12): vendor templates, a contract per client, sending for
 * signature in the app or by link, AI edits on request and a drawn signature.
 *
 * A document body is plain text. Lines that start with "# " / "## " are headings; an empty line
 * separates paragraphs. Fields are written as {{label}} (Hebrew label, e.g. {{שם הלקוח}}) and
 * stay in the body: a contract keeps the vendor's values in `fields`, and the server adds live
 * values from the client card (`defaults`). Signer fields are filled by the client at signing;
 * any other field left empty is printed as a fill-in line.
 */
import { z } from 'zod';

import { formatAgorot } from './format';

export const CONTRACT_STATUSES = ['draft', 'sent', 'signed', 'cancelled'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  draft: 'טיוטה',
  sent: 'ממתין לחתימה',
  signed: 'נחתם',
  cancelled: 'בוטל',
};

/** How a field is typed in the fields panel. */
export type FieldKind = 'text' | 'long' | 'date' | 'time' | 'money' | 'phone' | 'email' | 'id';
export type FieldGroup = 'client' | 'event' | 'money' | 'business' | 'signer' | 'custom';

/** Fields the server fills from the client card, the business and the date. */
export const CONTRACT_FIELDS = [
  { key: 'client_name', label: 'שם הלקוח', group: 'client', kind: 'text' },
  { key: 'client_phone', label: 'טלפון הלקוח', group: 'client', kind: 'phone' },
  { key: 'client_email', label: 'אימייל הלקוח', group: 'client', kind: 'email' },
  { key: 'event_date', label: 'תאריך האירוע', group: 'event', kind: 'date' },
  { key: 'event_location', label: 'מקום האירוע', group: 'event', kind: 'text' },
  { key: 'event_start', label: 'שעת התחלה', group: 'event', kind: 'time' },
  { key: 'event_end', label: 'שעת סיום', group: 'event', kind: 'time' },
  { key: 'package_name', label: 'החבילה', group: 'event', kind: 'text' },
  { key: 'service_details', label: 'פירוט השירות', group: 'event', kind: 'long' },
  { key: 'total_price', label: 'המחיר הכולל', group: 'money', kind: 'money' },
  { key: 'deposit', label: 'מקדמה', group: 'money', kind: 'money' },
  { key: 'balance', label: 'יתרה לתשלום', group: 'money', kind: 'money' },
  { key: 'business_name', label: 'שם העסק', group: 'business', kind: 'text' },
  { key: 'vendor_name', label: 'שם נותן השירות', group: 'business', kind: 'text' },
  { key: 'business_id', label: 'ח.פ. / ע.מ.', group: 'business', kind: 'id' },
  { key: 'business_address', label: 'כתובת העסק', group: 'business', kind: 'text' },
  { key: 'business_phone', label: 'טלפון העסק', group: 'business', kind: 'phone' },
  { key: 'today', label: 'תאריך היום', group: 'business', kind: 'date' },
] as const satisfies readonly { key: string; label: string; group: FieldGroup; kind: FieldKind }[];
export type ContractFieldKey = (typeof CONTRACT_FIELDS)[number]['key'];

/** Fields only the client knows: left open in the contract and filled in at signing. */
export const SIGNER_FIELDS = [
  { key: 'client_id', label: 'ת.ז. הלקוח', placeholder: '9 ספרות', ltr: true },
  { key: 'client_address', label: 'כתובת הלקוח', placeholder: 'רחוב, מספר ועיר', ltr: false },
] as const;
export type SignerFieldKey = (typeof SIGNER_FIELDS)[number]['key'];

/** Labels the code relies on. */
export const CONTRACT_FIELD_LABELS = {
  clientName: 'שם הלקוח',
  clientPhone: 'טלפון הלקוח',
  clientEmail: 'אימייל הלקוח',
  eventDate: 'תאריך האירוע',
  location: 'מקום האירוע',
  start: 'שעת התחלה',
  end: 'שעת סיום',
  packageName: 'החבילה',
  details: 'פירוט השירות',
  total: 'המחיר הכולל',
  deposit: 'מקדמה',
  balance: 'יתרה לתשלום',
  today: 'תאריך היום',
  idNumber: 'ת.ז. הלקוח',
  address: 'כתובת הלקוח',
} as const;
const F = CONTRACT_FIELD_LABELS;

export const FIELD_GROUP_LABELS: Record<FieldGroup, string> = {
  client: 'פרטי הלקוח',
  event: 'האירוע',
  money: 'תשלום',
  business: 'העסק',
  signer: 'הלקוח ימלא בחתימה',
  custom: 'פרטים נוספים',
};

export type FieldInfo = { label: string; group: FieldGroup; kind: FieldKind; signer: boolean; known: boolean };

const KNOWN = new Map<string, FieldInfo>([
  ...CONTRACT_FIELDS.map((f) => [f.label, { label: f.label, group: f.group, kind: f.kind, signer: false, known: true }] as const),
  ...SIGNER_FIELDS.map((f) => [f.label, { label: f.label, group: 'signer', kind: f.key === 'client_id' ? 'id' : 'text', signer: true, known: true }] as const),
]);
/** English keys an AI or an import may write instead of the Hebrew label. */
const KEY_TO_LABEL = new Map<string, string>([...CONTRACT_FIELDS, ...SIGNER_FIELDS].map((f) => [f.key, f.label]));

/** Group, input kind and role of a field label (unknown labels are the vendor's own fields). */
export function fieldInfo(label: string): FieldInfo {
  return KNOWN.get(label) ?? { label, group: 'custom', kind: 'text', signer: false, known: false };
}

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

/** {{...}} without a value: the vendor's blanks (signer fields are not counted). */
export function openBlanks(body: string): string[] {
  return fieldsIn(body).filter((l) => !isSignerField(l));
}

/** Vendor fields in the text that still have no value (sending warns about these). */
export function missingFields(body: string, values: Record<string, string | null | undefined>): string[] {
  return openBlanks(body).filter((l) => !values[l]?.trim());
}

/** Replace {{label}} with values; labels without a value stay as they are. */
export function fillFields(body: string, values: Record<string, string | null | undefined>): string {
  return body.replace(FIELD_RE, (whole, label: string) => {
    const v = values[label.trim()];
    return v != null && v.trim() !== '' ? v : whole;
  });
}

/** A field left empty, as printed: a line to fill in by hand. */
export const BLANK_LINE = '__________';

/** The text the client reads: values filled, empty vendor fields as lines, signer fields kept. */
export function publicText(body: string, values: Record<string, string | null | undefined>): string {
  return fillFields(body, values).replace(FIELD_RE, (whole, label: string) => (isSignerField(label.trim()) ? whole : BLANK_LINE));
}

/** Every remaining {{field}} as a fill-in line (the final, signed text). */
export function blankOut(body: string): string {
  return body.replace(FIELD_RE, BLANK_LINE);
}

/** Split text into plain and field parts (for highlighting fields on screen). */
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
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*#{2,}\s*\S/.test(line)) {
      flush();
      blocks.push({ kind: 'h2', text: line.replace(/^\s*#+\s*/, '').replace(/\s*#+\s*$/, '') });
    } else if (/^\s*#\s*\S/.test(line)) {
      flush();
      blocks.push({ kind: 'h1', text: line.replace(/^\s*#\s*/, '').replace(/\s*#+\s*$/, '') });
    } else if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return blocks;
}

/** Blocks → body text. */
export function serializeDocument(blocks: DocBlock[]): string {
  return blocks
    .map((b) => ({ ...b, text: b.text.replace(/\r\n?/g, '\n').trim() }))
    .filter((b) => b.text)
    .map((b) =>
      b.kind === 'h1'
        ? `# ${b.text.replace(/\n+/g, ' ')}`
        : b.kind === 'h2'
          ? `## ${b.text.replace(/\n+/g, ' ')}`
          : b.text
              .split('\n')
              .map((l) => l.replace(/^\s*#+\s*/, ''))
              .join('\n')
              .replace(/\n{2,}/g, '\n'),
    )
    .join('\n\n');
}

const SECTION_RE = /^(\d{1,2})[.)]\s+/;
const CLAUSE_RE = /^(\d{1,2})\.(\d{1,2})[.)]?\s+/;

/**
 * Numbers the sections ("## 3. ...") in order, and each section's clauses ("3.1 ...") inside
 * it. Unnumbered headings ("## בין") and lines that only look like numbers stay as they are.
 */
export function renumberDocument(body: string): string {
  const blocks = parseDocument(body);
  let section = 0;
  let original: number | null = null;
  let clause = 0;
  for (const b of blocks) {
    if (b.kind === 'h2') {
      const m = SECTION_RE.exec(b.text);
      if (m) {
        section += 1;
        original = Number(m[1]);
        clause = 0;
        b.text = `${section}. ${b.text.slice(m[0].length)}`;
      } else original = null;
    } else if (b.kind === 'p' && original != null) {
      b.text = b.text
        .split('\n')
        .map((line) => {
          const c = CLAUSE_RE.exec(line);
          if (!c || Number(c[1]) !== original) return line;
          clause += 1;
          return `${section}.${clause} ${line.slice(c[0].length)}`;
        })
        .join('\n');
    }
  }
  return serializeDocument(blocks);
}

const HEBREW_OR_LATIN = /[A-Za-z֐-׿]/;
/** A field label as written by a person or an AI → our label (English keys → Hebrew labels). */
function cleanLabel(raw: string) {
  const l = raw.replace(/[{}[\]«»*#_`]/g, '').replace(/\s+/g, ' ').trim();
  return KEY_TO_LABEL.get(l) ?? KEY_TO_LABEL.get(l.toLowerCase()) ?? l;
}

/**
 * Plain contract text without markdown or template symbols: "###" and "**bold**" headings
 * become headings, bullets become "•", tables become lines, {x} / [label] / «x» become fields,
 * stray braces and markdown marks are removed.
 */
export function sanitizeDocument(input: string): string {
  let s = input.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/<br\s*\/?>/gi, '\n');
  // Field spellings → {{label}}.
  s = s.replace(/\{{3,}\s*([^{}\n]+?)\s*\}{3,}/g, '{{$1}}');
  s = s.replace(/«\s*([^«»\n]{1,40}?)\s*»/g, (_w, l: string) => `{{${l}}}`);
  s = s.replace(/(^|[^{])\{\s*([^{}\n]{1,40}?)\s*\}(?!\})/g, (w, pre: string, l: string) => (HEBREW_OR_LATIN.test(l) ? `${pre}{{${l}}}` : w));
  s = s.replace(/\[\s*([^[\]\n]{1,40}?)\s*\]/g, (w, l: string) => {
    const label = cleanLabel(l);
    return KNOWN.has(label) ? `{{${label}}}` : w;
  });
  s = s.replace(FIELD_RE, (_w, l: string) => `{{${cleanLabel(l)}}}`);

  const lines: string[] = [];
  for (const raw of s.split('\n')) {
    let line = raw.replace(/\s+$/, '');
    if (/^\s*([-*=_]\s*){3,}$/.test(line) && !/^\s*_+\s*$/.test(line)) continue; // --- rules
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) continue; // table separator
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(' · ');
    }
    line = line.replace(/^\s*>\s?/, '');
    const heading = /^\s*(#{1,6})\s*(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const text = stripInline(heading[2]!);
      if (!text) continue;
      lines.push(`${heading[1]!.length === 1 ? '#' : '##'} ${text}`);
      continue;
    }
    const boldLine = /^\s*(\*\*|__)([^*_\n]{1,80}?)\1\s*:?\s*$/.exec(line);
    if (boldLine) {
      lines.push(`## ${boldLine[2]!.trim()}`);
      continue;
    }
    line = line.replace(/^(\s*)[-*+•]\s+/, '$1• ');
    lines.push(stripInline(line));
  }
  s = lines.join('\n');

  // Braces that are not part of a {{field}}.
  s = s
    .split(/(\{\{[^{}\n]+?\}\})/g)
    .map((part, i) => (i % 2 ? part : part.replace(/[{}]/g, '')))
    .join('');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

function stripInline(t: string) {
  return t
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, '$1$2')
    .replace(/`+/g, '')
    .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*/g, '');
}

/** A title without markdown or field marks. */
export function cleanTitle(t: string): string {
  return t.replace(/[{}#*`_«»]/g, '').replace(/\s+/g, ' ').trim();
}

/** A field value as stored: one paragraph, no field marks, no heading marks. */
export function cleanFieldValue(v: string): string {
  return v
    .replace(/\r\n?/g, '\n')
    .replace(/[{}]/g, '')
    .replace(/^\s*#+\s*/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// ---------- values ----------
const pad2 = (n: number) => String(n).padStart(2, '0');

/** 2027-03-12 → 12.3.2027 */
export function dateHe(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return y && m && d ? `${Number(d)}.${Number(m)}.${y}` : '';
}

/** "12.3.2027", "12/03/27" or "2027-03-12" → "2027-03-12" (null when it is not a real date). */
export function parseDateHe(input: string | null | undefined): string | null {
  const s = (input ?? '').trim();
  let y: number;
  let m: number;
  let d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(s))) {
    [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3])];
    if (y < 100) y += 2000;
  } else return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** "20:00", "8:30" or "20" → "20:00" (null when it is not a time). */
export function parseTimeHe(input: string | null | undefined): string | null {
  const r = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec((input ?? '').trim());
  if (!r) return null;
  const h = Number(r[1]);
  const m = Number(r[2] ?? 0);
  return h < 24 && m < 60 ? `${pad2(h)}:${pad2(m)}` : null;
}

/** "‏12,345 ₪", "12345" or "₪ 3,000.50" → agorot (null when the text is not one amount). */
export function parseMoney(input: string | null | undefined): number | null {
  const s = (input ?? '').replace(/[\s‎‏₪]|ש"ח|ש״ח|שקלים|שקל|ILS|NIS/gi, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) && n < 100_000_000 ? Math.round(n * 100) : null;
}

/** An amount as written in a contract ("‏12,345 ₪"). */
export const formatMoneyField = (agorot: number) => formatAgorot(agorot);

/**
 * The values a contract shows: the card values (`defaults`), then the vendor's own values
 * (`overrides`, where "" means "leave empty"). The balance follows the total and the deposit
 * unless the vendor wrote one.
 */
export function effectiveFields(defaults: Record<string, string | null | undefined>, overrides: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(defaults)) if (v) out[k] = v;
  Object.assign(out, overrides);
  if (!(F.balance in overrides)) {
    const total = parseMoney(out[F.total]);
    const deposit = parseMoney(out[F.deposit]);
    if (total != null && deposit != null) out[F.balance] = formatMoneyField(Math.max(total - deposit, 0));
    else if (F.total in overrides || F.deposit in overrides) delete out[F.balance];
  }
  return out;
}

/** "*****018": an ID number as shown to anyone holding the link. */
export function maskIdNumber(id: string): string {
  const digits = id.replace(/\D/g, '');
  return digits.length > 3 ? `*****${digits.slice(-3)}` : '***';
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
  /** "" when the contract has no client yet. */
  clientName: string;
  eventDate: string | null;
  leadId: string | null;
  createdAt: string;
  sentAt: string | null;
  signedAt: string | null;
};

export type ContractDTO = ContractListItem & {
  /** The text with its {{fields}} (the signed text once signed). */
  body: string;
  templateId: string | null;
  weddingId: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  /** The vendor's values for fields ("" = leave empty). Fixed when the contract is sent. */
  fields: Record<string, string>;
  /** Values from the client card, the business and today (drafts only). */
  defaults: Record<string, string>;
  /** The linked client in the CRM. */
  lead: { id: string; name: string; status: string; app: boolean } | null;
  /** Public signing link token (set while sent / signed). */
  token: string | null;
  viewedAt: string | null;
  cancelledAt: string | null;
  vendorSignature: Signature | null;
  signer: SignerDTO | null;
};

/** PUT /contracts/:id: the contract, and the client card fields updated from it. */
export type ContractSaveResult = ContractDTO & { leadUpdated: string[] };

/** What sending did around the contract (CRM and calendar). */
export type ContractAutomation = {
  leadId: string | null;
  leadCreated: boolean;
  /** The client's stage after sending. */
  leadStatus: string | null;
  statusChanged: boolean;
  calendarAdded: boolean;
  calendarDate: string | null;
  /** A deposit written in the contract: the app offers a receipt for it. */
  depositAgorot: number | null;
};
export type ContractSendResult = { contract: ContractDTO; postedToChat: boolean; automation: ContractAutomation };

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
  /** Values filled in, empty vendor fields as lines; only signer fields stay as {{fields}}. */
  body: string;
  clientName: string;
  vendor: { businessName: string; logoUrl: string | null; slug: string; phone: string | null };
  vendorSignature: Signature | null;
  signerFields: { label: string; placeholder: string; ltr: boolean }[];
  sentAt: string | null;
  /** The ID number is masked ("*****018"). */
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

/** An AI draft or an imported document, ready to save as a template. */
export type AiWrittenTemplate = { name: string; body: string; notes: string[] };

// ---------- inputs ----------
const body = z.string().max(60_000);
const fieldsRecord = z
  .record(z.string().min(1).max(60), z.string().max(2000))
  .refine((r) => Object.keys(r).length <= 80, 'יותר מדי שדות');
export const contractTemplateInputSchema = z.object({ name: z.string().trim().min(1).max(120), body: body });
export const contractCreateSchema = z.object({
  leadId: z.uuid().nullable().optional(),
  templateId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(160).optional(),
  /** The client's name when there is no lead ("" / missing: no client yet). */
  clientName: z.string().trim().max(160).optional(),
  /** Index in STARTER_TEMPLATES (when no templateId). */
  starter: z.number().int().min(0).max(9).optional(),
});
export const contractUpdateSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  body: body.optional(),
  /** All the vendor's field values (replaces the saved ones). */
  fields: fieldsRecord.optional(),
  /** Also save the client's details from the fields to the client card. */
  syncLead: z.boolean().optional(),
});
export const contractSendSchema = z.object({
  vendorSignature: signatureSchema.nullable().optional(),
  saveSignature: z.boolean().optional(),
  /** Send even though some fields are empty (they print as fill-in lines). */
  allowBlanks: z.boolean().optional(),
});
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

export const LEGAL_DISCLAIMER = 'הנוסח הסופי של ההסכם באחריות העסק. מומלץ שעורך דין יעבור על התבנית שלכם.';

// ---------- starter templates ----------
/** "## n. title" and its clauses "n.1 ...", one clause per paragraph. */
const section = (n: number, title: string, clauses: string[]) => [`## ${n}. ${title}`, ...clauses.map((c, i) => `${n}.${i + 1} ${c}`)].join('\n\n');

const PARTIES = (provider: string) => `## בין

{{שם העסק}}, ח.פ. / ע.מ. {{ח.פ. / ע.מ.}}
כתובת: {{כתובת העסק}} · טלפון: {{טלפון העסק}}
(להלן: "${provider}")

## לבין

{{שם הלקוח}}, ת.ז. {{ת.ז. הלקוח}}
כתובת: {{כתובת הלקוח}} · טלפון: {{טלפון הלקוח}}
(להלן: "הלקוח")`;

const PAYMENT = (n: number, extra: string[] = []) =>
  section(n, 'התמורה ותנאי התשלום', [
    'התמורה הכוללת עבור השירות היא {{המחיר הכולל}}, כולל מע"מ ככל שחל.',
    'עם חתימת ההסכם ישלם הלקוח מקדמה בסך {{מקדמה}}, על חשבון התמורה. המועד נשמר עבור הלקוח עם קבלת המקדמה.',
    'יתרת התמורה בסך {{יתרה לתשלום}} תשולם לא יאוחר ממועד האירוע, אלא אם הוסכם אחרת בכתב.',
    'על כל תשלום תינתן ללקוח קבלה או חשבונית כדין.',
    'סכום שלא ישולם במועדו יישא הפרשי הצמדה וריבית כחוק, מהמועד שנקבע לתשלומו ועד לתשלומו בפועל.',
    ...extra,
  ]);

/** "נותן השירות" → "לנותן השירות", "הצלם" → "לצלם". */
const toParty = (provider: string) => `ל${provider.startsWith('ה') ? provider.slice(1) : provider}`;

const CANCELLATION = (n: number, provider: string) =>
  section(n, 'ביטול ושינוי מועד', [
    'הודעת ביטול תימסר בכתב, לרבות בדואר אלקטרוני או בהודעה כתובה.',
    'ככל שהסכם זה נכרת בעסקת מכר מרחוק וחל עליו חוק הגנת הצרכן, התשמ"א־1981, רשאי הלקוח לבטלו בתוך 14 ימים מיום החתימה, ובלבד שהביטול ייעשה לפחות 2 ימים שאינם ימי מנוחה לפני מועד האירוע. במקרה זה יוחזרו ללקוח הסכומים ששילם, בניכוי דמי ביטול בשיעור 5% מהתמורה או 100 ש"ח, לפי הנמוך מביניהם.',
    `בכל ביטול אחר על ידי הלקוח ישולמו ${toParty(provider)} דמי ביטול מתוך התמורה הכוללת, לפי מועד מסירת ההודעה:\n(א) 90 ימים או יותר לפני האירוע: 10%.\n(ב) בין 89 ל־30 ימים לפני האירוע: 30%.\n(ג) פחות מ־30 ימים לפני האירוע: 50%.`,
    `הוזמן המועד שבוטל לאירוע אחר בתמורה דומה, ישיב ${provider} ללקוח את דמי הביטול, בניכוי הוצאות שהוציא בפועל ושאינן ניתנות להשבה.`,
    'סכומים שיש להחזיר ללקוח לפי סעיף זה יוחזרו בתוך 14 ימים מיום קבלת הודעת הביטול.',
    `שינוי מועד האירוע ייעשה בתיאום ובכפוף לזמינות ${provider}. נקבע מועד חדש בתוך 12 חודשים מהמועד המקורי, יועברו התשלומים ששולמו למועד החדש, והשינוי לא ייחשב ביטול.`,
  ]);

const ABSENCE = (n: number, provider: string, replacement: string) =>
  section(n, `היעדרות ${provider} והחלפה`, [
    `נבצר מ${provider} לספק את השירות בעצמו מסיבה שאינה בשליטתו, כגון מחלה או מקרה חירום, יודיע על כך ללקוח מיד, ויציע במקומו ${replacement} ברמה מקצועית דומה.`,
    `ההחלפה תיעשה רק בהסכמת הלקוח. לא הסכים הלקוח להחלפה, או לא נמצא מחליף מתאים, יחזיר ${provider} ללקוח את כל הסכומים ששולמו, בתוך 14 ימים.`,
    `ביטל ${provider} את ההסכם שלא מסיבה כאמור, יחזיר ללקוח את כל הסכומים ששולמו, בלי לגרוע מכל זכות אחרת של הלקוח לפי דין.`,
  ]);

const FORCE_MAJEURE = (n: number, provider: string) =>
  section(n, 'כוח עליון', [
    'צד לא יישא באחריות לאי קיום התחייבות שנגרם בשל נסיבות שאינן בשליטתו ושלא ניתן היה לצפותן, לרבות מלחמה, מבצע צבאי, הנחיות פיקוד העורף או רשות מוסמכת המגבילות התקהלות, מגפה, אסון טבע או שביתה כללית.',
    'במקרה כזה יתאמו הצדדים מועד חלופי בתוך 12 חודשים, והתשלומים ששולמו ייזקפו למועד החדש.',
    `לא נמצא מועד חלופי מוסכם, יוחזרו ללקוח הסכומים ששילם, בניכוי הוצאות שהוציא ${provider} בפועל לצורך האירוע ושאינן ניתנות להשבה.`,
  ]);

const EXTRAS = (n: number, provider: string) =>
  section(n, 'שעות נוספות ותוספות', [
    'הארכת השירות מעבר לשעות שסוכמו, או שירותים ופריטים נוספים, יינתנו רק בהסכמת שני הצדדים.',
    `התמורה עבורם תהיה כפי שיסוכם בין הצדדים, ובהיעדר הסכמה, לפי המחירון של ${provider} באותה עת.`,
    'התשלום עבור שעות נוספות ותוספות ישולם לא יאוחר מ־7 ימים לאחר האירוע, אלא אם הוסכם אחרת.',
  ]);

const GENERAL = (n: number) =>
  section(n, 'כללי', [
    'הסכם זה ממצה את ההסכמות בין הצדדים. כל שינוי בו ייעשה בכתב ובהסכמת שני הצדדים.',
    'ויתור, הנחה או ארכה שנתן צד לא ייחשבו ויתור על זכויותיו, אלא אם נעשו בכתב.',
    'הצדדים מסכימים כי חתימתם האלקטרונית על הסכם זה מחייבת אותם כחתימה בכתב ידם, ועותק חתום שיישלח אליהם ישמש כמקור.',
    'הודעות לפי הסכם זה יישלחו לפרטי ההתקשרות של הצדדים כמפורט בהסכם, לרבות בדואר אלקטרוני או בהודעה כתובה.',
    'על הסכם זה יחולו דיני מדינת ישראל.',
  ]);

const SIGN_OFF = 'ולראיה באו הצדדים על החתום.';

export const STARTER_TEMPLATES: { name: string; body: string }[] = [
  {
    name: 'הסכם למתן שירותים לאירוע',
    body: [
      '# הסכם למתן שירותים לאירוע',
      'שנערך ונחתם ביום {{תאריך היום}}',
      PARTIES('נותן השירות'),
      'הואיל ונותן השירות עוסק במתן שירותים לאירועים;\nוהואיל והלקוח מעוניין לקבל מנותן השירות את השירות המפורט בהסכם זה לאירוע שלו;\nלפיכך הוסכם בין הצדדים כדלקמן:',
      section(1, 'השירות', [
        'נותן השירות יספק ללקוח את השירות הבא: {{החבילה}}.',
        'השירות כולל: {{פירוט השירות}}.',
        'שירות, ציוד או פריט שאינו מפורט בסעיף זה אינו כלול בתמורה, ויינתן רק בהסכמה נפרדת.',
      ]),
      section(2, 'מועד ומקום האירוע', [
        'האירוע ייערך ביום {{תאריך האירוע}} ב{{מקום האירוע}}.',
        'השירות יינתן בין השעות {{שעת התחלה}} ל־{{שעת סיום}}. מועדי ההגעה, ההקמה והפירוק יתואמו מראש עם הלקוח ועם מקום האירוע.',
        'הלקוח יודיע לנותן השירות בכתב על כל שינוי בפרטי האירוע, בשעות או במקום, מוקדם ככל האפשר ולא יאוחר מ־14 ימים לפני האירוע.',
      ]),
      PAYMENT(3),
      CANCELLATION(4, 'נותן השירות'),
      ABSENCE(5, 'נותן השירות', 'נותן שירות אחר'),
      FORCE_MAJEURE(6, 'נותן השירות'),
      EXTRAS(7, 'נותן השירות'),
      section(8, 'אחריות והתחייבויות', [
        'נותן השירות יספק את השירות במקצועיות, ברמה גבוהה ובהתאם לפירוט שבהסכם.',
        'הלקוח יאפשר לנותן השירות גישה למקום האירוע, ויוודא שיש בו את התנאים הנדרשים למתן השירות, כגון חשמל, מקום ואישורי כניסה.',
        'נותן השירות לא יישא באחריות לנזק שנגרם בשל מעשה או מחדל של הלקוח, אורחיו, מקום האירוע או ספקים אחרים שאינם מטעמו.',
        'אחריותו הכוללת של נותן השירות לפי הסכם זה מוגבלת לסכום התמורה ששולם לו בפועל, למעט נזק שנגרם בזדון או ברשלנות רבתי.',
      ]),
      section(9, 'צילום ופרסום', [
        'נותן השירות רשאי לצלם את עבודתו באירוע ולפרסם את התמונות לצורך הצגת עבודותיו, ובלבד שלא יפרסם תמונות שבהן הלקוח או אורחיו מזוהים, בלי הסכמת הלקוח.',
        'הלקוח רשאי להודיע לנותן השירות בכתב שאינו מסכים לפרסום כלל.',
      ]),
      GENERAL(10),
      SIGN_OFF,
    ].join('\n\n'),
  },
  {
    name: 'הסכם צילום ווידאו לאירוע',
    body: [
      '# הסכם צילום ווידאו לאירוע',
      'שנערך ונחתם ביום {{תאריך היום}}',
      PARTIES('הצלם'),
      section(1, 'השירות', [
        'הצלם יצלם את האירוע של הלקוח ביום {{תאריך האירוע}} ב{{מקום האירוע}}, בין השעות {{שעת התחלה}} ל־{{שעת סיום}}.',
        'החבילה: {{החבילה}}.',
        'החבילה כוללת: {{פירוט השירות}}.',
        'הלקוח יעביר לצלם, עד 7 ימים לפני האירוע, את לוח הזמנים של האירוע ואת פרטי אנשי הקשר ביום האירוע.',
      ]),
      PAYMENT(2, ['מסירת התוצרים הסופיים מותנית בתשלום מלוא התמורה.']),
      section(3, 'מסירת התוצרים', [
        'התמונות הערוכות יימסרו ללקוח בתוך 45 ימים מהאירוע, והסרט הערוך בתוך 90 ימים מהאירוע, בקישור להורדה.',
        'הלקוח רשאי לבקש סבב תיקונים אחד לסרט הערוך, בתוך 14 ימים ממסירתו. תיקונים נוספים יתומחרו בנפרד.',
        'הצלם ישמור עותק גיבוי של החומרים 12 חודשים לפחות מיום המסירה. מומלץ שהלקוח ישמור עותק משלו.',
        'הבחירה האמנותית בצילום ובעריכה, לרבות סגנון, זוויות ועיבוד, נתונה לשיקול דעתו המקצועי של הצלם, בהתאם לסגנון שהוצג ללקוח.',
      ]),
      section(4, 'זכויות יוצרים ושימוש בתוצרים', [
        'זכויות היוצרים בתמונות ובסרטים שמורות לצלם.',
        'הלקוח רשאי להשתמש בתוצרים לכל שימוש אישי, לרבות הדפסה ושיתוף ברשתות החברתיות. שימוש מסחרי ייעשה רק בהסכמת הצלם מראש.',
        'הצלם רשאי להשתמש בתוצרים לצורך הצגת עבודותיו, באתר וברשתות החברתיות, אלא אם הודיע לו הלקוח בכתב שאינו מסכים לכך. הצלם לא יפרסם תמונות שעלולות לפגוע בלקוח או באורחיו.',
      ]),
      CANCELLATION(5, 'הצלם'),
      ABSENCE(6, 'הצלם', 'צלם מחליף'),
      FORCE_MAJEURE(7, 'הצלם'),
      EXTRAS(8, 'הצלם'),
      section(9, 'אחריות', [
        'הצלם יעשה כל מאמץ מקצועי לתעד את רגעי האירוע, אך אינו אחראי לרגעים שלא צולמו בשל שינוי בלוח הזמנים, הגבלות של מקום האירוע או מכשולים שאינם בשליטתו.',
        'הצלם יעבוד עם ציוד גיבוי. אבדו חומרים בשל תקלה טכנית שאינה בשליטת הצלם, אחריותו מוגבלת להחזר יחסי של התמורה עבור החלק שאבד.',
        'אחריותו הכוללת של הצלם לפי הסכם זה מוגבלת לסכום התמורה ששולם לו בפועל, למעט נזק שנגרם בזדון או ברשלנות רבתי.',
        'הלקוח יאפשר לצלם ולצוותו גישה לכל חלקי האירוע, ובאירוע הנמשך יותר מ־4 שעות יספק להם ארוחה ומקום ישיבה.',
      ]),
      GENERAL(10),
      SIGN_OFF,
    ].join('\n\n'),
  },
  {
    name: 'אישור הזמנה ותשלום מקדמה',
    body: [
      '# אישור הזמנה ותשלום מקדמה',
      'שנערך ונחתם ביום {{תאריך היום}}',
      '## הצדדים',
      'נותן השירות: {{שם העסק}}, ח.פ. / ע.מ. {{ח.פ. / ע.מ.}}, טלפון: {{טלפון העסק}}\nהלקוח: {{שם הלקוח}}, ת.ז. {{ת.ז. הלקוח}}, טלפון: {{טלפון הלקוח}}',
      section(1, 'פרטי ההזמנה', [
        'תאריך האירוע: {{תאריך האירוע}}',
        'מקום האירוע: {{מקום האירוע}}',
        'שעות השירות: {{שעת התחלה}} עד {{שעת סיום}}',
        'השירות: {{החבילה}}',
        'המחיר הכולל: {{המחיר הכולל}}, כולל מע"מ ככל שחל',
        'מקדמה: {{מקדמה}}',
        'יתרה לתשלום: {{יתרה לתשלום}}, עד מועד האירוע',
      ]),
      section(2, 'תנאים', [
        'המועד נשמר עבור הלקוח עם קבלת המקדמה, והמקדמה תיזקף על חשבון התמורה.',
        'ככל שחל על ההזמנה חוק הגנת הצרכן, התשמ"א־1981, רשאי הלקוח לבטלה בתוך 14 ימים מיום החתימה ולפחות 2 ימים שאינם ימי מנוחה לפני האירוע, בניכוי דמי ביטול של 5% מהתמורה או 100 ש"ח, לפי הנמוך מביניהם.',
        'בכל ביטול אחר ישולמו דמי ביטול מתוך התמורה הכוללת: 90 ימים או יותר לפני האירוע 10%, בין 89 ל־30 ימים לפני האירוע 30%, ופחות מ־30 ימים לפני האירוע 50%. הוזמן המועד לאירוע אחר, יוחזרו דמי הביטול בניכוי הוצאות בפועל.',
        'נבצר מנותן השירות לתת את השירות, יוצע מחליף ברמה דומה בהסכמת הלקוח. לא הסכים הלקוח, יוחזרו לו כל הסכומים ששולמו.',
        'נמנע קיום האירוע בשל כוח עליון, כגון מלחמה, הנחיות פיקוד העורף או מגפה, יתואם מועד חלופי בתוך 12 חודשים. לא נמצא מועד כזה, יוחזרו הסכומים ששולמו בניכוי הוצאות בפועל.',
        'שעות נוספות ותוספות יינתנו בהסכמה מראש, לפי המחירון של נותן השירות.',
        'הצדדים מסכימים כי חתימתם האלקטרונית מחייבת אותם כחתימה בכתב ידם. על ההזמנה יחולו דיני מדינת ישראל.',
      ]),
      SIGN_OFF,
    ].join('\n\n'),
  },
];
