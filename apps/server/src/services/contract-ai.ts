/**
 * Claude for contracts (spec §12): change a document on request ("change the ID to…, the deposit
 * to…"), write a new template from a description, or turn an uploaded contract (PDF / photo)
 * into a template.
 *
 * Edits come back as exact find → replace pairs, not a rewritten document, so nothing outside
 * the request can change silently, and the vendor sees each change before it is saved.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';

import {
  cleanTitle,
  CONTRACT_FIELDS,
  fieldToken,
  renumberDocument,
  sanitizeDocument,
  SIGNER_FIELDS,
  type AiEditProposal,
  type AiWrittenTemplate,
} from '@soon/shared';

import { env } from '../env';

const MODEL = 'claude-opus-5-5';
let client: Anthropic | null = null;
const ai = () => (client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }));

export const aiAvailable = () => Boolean(env.ANTHROPIC_API_KEY);

export class AiError extends Error {}

// ---------- daily limit per vendor (in memory; one server process) ----------
const DAILY_LIMIT = 60;
const usage = new Map<string, { day: string; n: number }>();
export function takeAiQuota(vendorId: string): boolean {
  const day = new Date().toISOString().slice(0, 10);
  const u = usage.get(vendorId);
  if (!u || u.day !== day) {
    usage.set(vendorId, { day, n: 1 });
    return true;
  }
  if (u.n >= DAILY_LIMIT) return false;
  u.n++;
  return true;
}

const FIELD_GUIDE = [
  'שדות אוטומטיים (נכתבים בדיוק כך, עם סוגריים מסולסלים כפולים):',
  ...CONTRACT_FIELDS.map((f) => `- ${fieldToken(f.label)}`),
  'שדות שהלקוח ממלא בעצמו בזמן החתימה:',
  ...SIGNER_FIELDS.map((f) => `- ${fieldToken(f.label)}`),
  'אפשר גם שדה חופשי, למשל {{שעת הגעה}}, כשחסר פרט שהספק ימלא לפני השליחה. שדה נכתב תמיד עם שני סוגריים מסולסלים משני הצדדים, ולעולם לא עם סוגר אחד, סוגריים מרובעים או «».',
].join('\n');

const FORMAT_GUIDE =
  'פורמט המסמך: טקסט רגיל. שורה שמתחילה ב-"# " היא כותרת המסמך (אחת בלבד, בראש המסמך), שורה שמתחילה ב-"## " היא כותרת סעיף, ושורה ריקה מפרידה בין פסקאות. ' +
  'כותרת סעיף ממוספרת כך: "## 3. ביטול ושינוי מועד". כל תת-סעיף הוא פסקה נפרדת שמתחילה במספר שלו, למשל "3.1 ...", "3.2 ...". ' +
  'אסור להשתמש ב-Markdown אחר: בלי **, בלי ###, בלי טבלאות, בלי קווים מפרידים ובלי רשימות עם כוכביות או מקפים. לפירוט בתוך סעיף כותבים (א), (ב), (ג) בשורות נפרדות.';

// ---------- edit ----------
const editOutput = z.object({
  summary: z.string(),
  edits: z.array(
    z.object({
      find: z.string(),
      replace: z.string(),
      all: z.boolean(),
      note: z.string(),
    }),
  ),
  questions: z.array(z.string()),
});

const EDIT_SYSTEM = [
  'את/ה עורך/ת מסמכים משפטיים בעברית עבור ספקי חתונות בישראל (צלמים, אולמות, DJ וכו׳). הספק מבקש שינויים בחוזה או בתבנית, ואת/ה מחזיר/ה רשימת החלפות מדויקות.',
  'כללים:',
  '1. משנים רק את מה שהספק ביקש, ואת מה שחייב להשתנות בעקבות זה כדי שהמסמך יישאר עקבי (למשל: שינוי מקדמה מחייב עדכון היתרה אם היא כתובה כמספר). לא משפרים ניסוח, לא מתקנים דברים אחרים ולא מוסיפים סעיפים שלא התבקשו.',
  '2. כל החלפה: find הוא קטע טקסט שמופיע במסמך בדיוק אות באות (כולל רווחים וסימני פיסוק), ארוך מספיק כדי להיות חד-משמעי, ובדרך כלל משפט או שורה אחת. replace הוא הטקסט החדש במקומו. all=true רק כשצריך להחליף את אותו קטע בכל מקום שהוא מופיע.',
  '3. כדי להוסיף סעיף או משפט: find הוא הטקסט שאחריו מוסיפים, ו-replace הוא אותו טקסט ואחריו התוספת. כדי למחוק: replace ריק או הטקסט בלי החלק שנמחק.',
  '4. כשהבקשה עמומה או חסר נתון (למשל "תשנה את המקדמה" בלי סכום), לא מנחשים: לא עושים החלפה לחלק הזה ומוסיפים שאלה קצרה ל-questions.',
  '5. סכומים כותבים כמו במסמך (למשל ₪5,000). תאריכים בפורמט שהמסמך כבר משתמש בו.',
  '6. שומרים על השדות בסוגריים מסולסלים כפולים כמו שהם, אלא אם הספק ביקש לשים ערך קבוע במקום שדה.',
  '7. summary: משפט או שניים בעברית פשוטה שמתארים מה שונה. note: הסבר קצר לכל החלפה.',
  FORMAT_GUIDE,
  FIELD_GUIDE,
].join('\n');

type Edit = z.infer<typeof editOutput>['edits'][number];

function applyEdits(body: string, edits: Edit[]) {
  let out = body;
  const changes: AiEditProposal['changes'] = [];
  const failed: Edit[] = [];
  for (const e of edits) {
    if (!e.find || e.find === e.replace) continue;
    const count = out.split(e.find).length - 1;
    if (count === 0 || (count > 1 && !e.all)) {
      failed.push(e);
      continue;
    }
    out = e.all ? out.split(e.find).join(e.replace) : out.replace(e.find, () => e.replace);
    changes.push({ before: e.find, after: e.replace, note: e.note });
  }
  return { body: out, changes, failed };
}

async function structured<T extends z.ZodType>(
  schema: T,
  params: { system: string; content: Anthropic.MessageParam['content']; maxTokens: number; effort: 'low' | 'medium' | 'high' },
  history: Anthropic.MessageParam[] = [],
): Promise<z.infer<T>> {
  const stream = ai().messages.stream({
    model: MODEL,
    max_tokens: params.maxTokens,
    thinking: { type: 'adaptive' },
    output_config: { effort: params.effort, format: zodOutputFormat(schema) },
    system: params.system,
    messages: [...history, { role: 'user', content: params.content }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new AiError('הבקשה לא אושרה על ידי ה-AI. נסו לנסח אותה אחרת.');
  if (msg.stop_reason === 'max_tokens') throw new AiError('המסמך ארוך מדי לעיבוד אחד. נסו לבקש שינוי קטן יותר.');
  const parsed = (msg as unknown as { parsed_output?: z.infer<T> | null }).parsed_output;
  if (parsed) return parsed;
  const text = msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
  const r = schema.safeParse(JSON.parse(text));
  if (!r.success) throw new AiError('התשובה של ה-AI לא הייתה תקינה. נסו שוב.');
  return r.data;
}

export async function aiEdit(body: string, instruction: string): Promise<AiEditProposal> {
  const ask = `המסמך הנוכחי:\n<document>\n${body}\n</document>\n\nהבקשה של הספק:\n<request>\n${instruction}\n</request>`;
  const first = await structured(editOutput, { system: EDIT_SYSTEM, content: ask, maxTokens: 16000, effort: 'medium' });
  let result = applyEdits(body, first.edits);
  let { summary, questions } = first;

  // One retry for edits whose `find` was not in the text exactly once.
  if (result.failed.length) {
    const retry = await structured(
      editOutput,
      {
        system: EDIT_SYSTEM,
        content:
          `חלק מההחלפות לא נמצאו במסמך בדיוק פעם אחת (find חייב להיות העתק מדויק מהמסמך):\n` +
          result.failed.map((f) => `- "${f.find}"`).join('\n') +
          `\n\nזה המסמך אחרי ההחלפות שכן הצליחו:\n<document>\n${result.body}\n</document>\n\nהחזירו רק את ההחלפות החסרות, עם find מדויק.`,
        maxTokens: 12000,
        effort: 'medium',
      },
      [
        { role: 'user', content: ask },
        { role: 'assistant', content: JSON.stringify(first) },
      ],
    );
    const second = applyEdits(result.body, retry.edits);
    result = { body: second.body, changes: [...result.changes, ...second.changes], failed: second.failed };
    questions = [...new Set([...questions, ...retry.questions])];
    if (retry.summary && !summary) summary = retry.summary;
  }

  // The vendor sees clean text: no markdown or stray braces, sections numbered in order.
  const changes = result.changes.map((c) => ({ ...c, after: sanitizeDocument(c.after) }));
  return { body: renumberDocument(sanitizeDocument(result.body)), summary, changes, questions, failed: result.failed.length };
}

// ---------- new template ----------
const docOutput = z.object({ name: z.string(), body: z.string(), notes: z.array(z.string()) });

/** AI text → plain contract text (no markdown, fields as {{label}}, sections numbered). */
function cleanWritten(d: z.infer<typeof docOutput>): AiWrittenTemplate {
  return { name: cleanTitle(d.name).slice(0, 120) || 'תבנית חדשה', body: d.body.trim() ? renumberDocument(sanitizeDocument(d.body)) : '', notes: d.notes.filter(Boolean).slice(0, 8) };
}

const WRITE_SYSTEM = [
  'את/ה מנסח/ת תבניות חוזים בעברית לספקי חתונות בישראל. התבנית תשמש את הספק שוב ושוב, לכן פרטי הלקוח, האירוע והתשלום נכתבים כשדות.',
  'כותבים בעברית ברורה ומקצועית, בסעיפים ממוספרים: הצדדים, השירות, מועד ומקום האירוע ושעות השירות, תמורה ותשלומים (מקדמה ויתרה), ביטול ושינוי מועד (כולל זכות הביטול לפי חוק הגנת הצרכן, ככל שחל), היעדרות נותן השירות והחלפה, כוח עליון, הגבלת אחריות, שעות נוספות ותוספות, שימוש בצילומים כשזה רלוונטי, כללי, ושורת "ולראיה באו הצדדים על החתום". לא מוסיפים שורות חתימה: האפליקציה מוסיפה אותן.',
  'לא מוסיפים מספר מוזמנים, אלא אם הספק ביקש. לא ממציאים פרטים: מה שלא ידוע נכתב כשדה. name: שם קצר לתבנית. notes: עד 3 משפטים קצרים לספק, עם מה שכדאי לבדוק.',
  FORMAT_GUIDE,
  FIELD_GUIDE,
].join('\n');

export async function aiDraft(description: string, vendorCategory: string): Promise<AiWrittenTemplate> {
  const d = await structured(docOutput, {
    system: WRITE_SYSTEM,
    content: `תחום העסק: ${vendorCategory}\nמה הספק רוצה בתבנית:\n<request>\n${description}\n</request>`,
    maxTokens: 24000,
    effort: 'medium',
  });
  return cleanWritten(d);
}

export async function aiImport(file: { mediaType: string; data: string }, vendorCategory: string): Promise<AiWrittenTemplate> {
  const source: Anthropic.ContentBlockParam =
    file.mediaType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } }
      : {
          type: 'image',
          source: { type: 'base64', media_type: file.mediaType as 'image/jpeg' | 'image/png' | 'image/webp', data: file.data },
        };
  const d = await structured(docOutput, {
    system:
      WRITE_SYSTEM +
      '\nהפעם הספק העלה חוזה קיים שלו. מעתיקים את הנוסח שלו כמו שהוא (לא משפרים ולא משנים תנאים), ורק מחליפים פרטים של לקוח מסוים, תאריכים, מקומות וסכומים של אירוע מסוים בשדות המתאימים. פרטי העסק עצמו (שם, ח.פ., כתובת) מחליפים בשדות העסק. אם הקובץ אינו חוזה, מחזירים body ריק ומסבירים ב-notes.',
    content: [source, { type: 'text', text: `תחום העסק: ${vendorCategory}. הפכו את החוזה המצורף לתבנית.` }],
    maxTokens: 32000,
    effort: 'medium',
  });
  return cleanWritten(d);
}
