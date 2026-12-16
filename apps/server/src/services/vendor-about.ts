/**
 * "Help me write" for the vendor's About text: turns the vendor's own words into a short About text.
 * Uses Claude when ANTHROPIC_API_KEY is set; otherwise one of several template texts, so it always works.
 * Variety: the vendor picks a tone, each request gets its own opening and shape, and "נוסח אחר"
 * sends the previous text so the next one is really different.
 */
import { createHash } from 'node:crypto';

import Anthropic from '@anthropic-ai/sdk';
import type { FastifyBaseLogger } from 'fastify';

import { REGIONS, type AboutTone } from '@soon/shared';

import { env } from '../env';

export type AboutFacts = {
  businessName: string;
  categorySlug: string;
  /** Shown name of the field (the vendor's own words for "other"). */
  categoryLabel: string;
  regions: string[];
  /** What the vendor typed (notes or a draft). */
  notes: string;
  tone: AboutTone;
  /** The text they already got ("נוסח אחר"). */
  previous?: string;
  /** Stable per vendor: picks the template, so two vendors don't get the same words. */
  seed: string;
};

let client: Anthropic | null = null;

export async function writeVendorAbout(f: AboutFacts, log: FastifyBaseLogger): Promise<{ text: string; source: 'ai' | 'template' }> {
  if (env.ANTHROPIC_API_KEY) {
    try {
      return { text: await writeWithClaude(f), source: 'ai' };
    } catch (err) {
      log.warn({ err }, 'AI about text failed; using the template');
    }
  }
  return { text: writeFromTemplate(f), source: 'template' };
}

/** "בצפון, בחיפה והקריות ובשרון" */
function regionText(regions: string[]) {
  if (regions.length >= REGIONS.length) return 'בכל הארץ';
  const names = regions.flatMap((r) => {
    const he: string | undefined = REGIONS.find((x) => x.slug === r)?.he;
    return he ? [`ב${he.startsWith('ה') ? he.slice(1) : he}`] : [];
  });
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}`;
}

// ---------- Claude ----------

const TONE_GUIDE: Record<AboutTone, string> = {
  warm: 'חם ואישי: קרוב ומרגש במידה, פונה אל הזוג ישירות ("אתם"), משפטים זורמים.',
  pro: 'מקצועי ותמציתי: ענייני ובטוח, משפטים קצרים, מתמקד במה שהזוג מקבל ובאיך העבודה מתנהלת. בלי סופרלטיבים.',
  light: 'צעיר וקליל: שפה יומיומית ועכשווית, קצב מהיר וחיוך קטן, בלי סלנג גס ובלי להתאמץ להצחיק.',
};

const OPENINGS = [
  'פתחו ברגע או בתמונה מיום החתונה (מה הזוג ירגיש, יראה או ישמע), לא בשם העסק.',
  'פתחו במה שמייחד את העסק, לפי מה שהספק כתב.',
  'פתחו בשאלה קצרה אל הזוג.',
  'פתחו במשפט קצר על הגישה של העסק או על הדרך שבה הוא עובד.',
  'פתחו בשם העסק ובמה שהוא עושה, במשפט אחד חד.',
];

const SHAPES = [
  'פסקה אחת, 60–100 מילים.',
  'שתי פסקאות קצרות עם שורה ריקה ביניהן (יחד 70–120 מילים): הראשונה על העסק והגישה, השנייה על מה הזוג מקבל ואיך מתחילים.',
];

/** What couples care about in each field, so the text talks about the right things. */
const CATEGORY_ANGLE: Record<string, string> = {
  venue: 'המקום עצמו: האווירה, החללים, הנוף או העיצוב, וחוויית האורחים.',
  photography: 'הסגנון הצילומי, רגעים אמיתיים ולא מבוימים, ואיך הזוג מרגיש בנוח מול המצלמה.',
  video: 'הסיפור של היום בסרט, הסגנון והקצב, ורגעים שרוצים לראות שוב.',
  social: 'תוכן מהיר לרשתות, רגעים מאחורי הקלעים, וקבלת סרטונים כבר באותו ערב.',
  dj: 'קריאת הקהל, רחבה מלאה, והתאמת המוזיקה לזוג ולאורחים.',
  makeup: 'מראה שמתאים לכלה ונשאר יפה כל הערב, ובוקר רגוע לפני החתונה.',
  hair: 'תסרוקת שמתאימה לכלה ולשמלה, עמידות לאורך הערב, ובוקר רגוע.',
  dresses: 'התאמה אישית, חוויית המדידות, ותחושה בטוחה ויפה ביום החתונה.',
  suits: 'גזרה מדויקת, התאמה אישית, ותחושה טובה של החתן ביום החתונה.',
  production: 'הובלת כל הפרטים, שקט נפשי לזוג, ותכנון מדויק.',
  design: 'שפה עיצובית שמתאימה לזוג, תשומת לב לפרטים, והאווירה שנוצרת.',
  flowers: 'עיצוב פרחוני, עונתיות וצבעים, והתאמה לסגנון של הזוג.',
  attractions: 'חוויה לאורחים, רגעים כיפיים ואנרגיה טובה באירוע.',
  magnets: 'מזכרת שהאורחים לוקחים הביתה, ושירות מהיר וזורם בזמן האירוע.',
  officiant: 'טקס אישי ומרגש, היכרות עם הזוג, והתאמה לדרך ולסגנון שלהם.',
  transportation: 'עמידה בזמנים, נוחות, והגעה בטוחה ורגועה של האורחים.',
  invitations: 'ההזמנה כרושם הראשון של החתונה, עיצוב והתאמה לסגנון של הזוג.',
  rings: 'עבודת יד, התאמה אישית, ותכשיט שמלווה את הזוג לכל החיים.',
  getting_ready_hotels: 'בוקר רגוע ונעים לפני החתונה, פרטיות, נוחות ומקום יפה לצילומים.',
  catering: 'טעמים וחומרי גלם, שירות לאורחים, והתאמה לתפריט ולכשרות.',
  alcohol: 'בר שמתאים לקהל, קוקטיילים ושירות מהיר לאורך הערב.',
  rsvp: 'סדר במספרים, מעקב אחרי האורחים, וחיסכון בזמן ובלחץ לזוג.',
  event_management: 'ניהול היום עצמו כך שהזוג רק נהנה, לוח זמנים מדויק וטיפול בכל תקלה.',
  photo_booths: 'חוויה לאורחים, תמונות מצחיקות ומזכרת שנשארת.',
};

/** Phrases every wedding vendor uses. */
const CLICHES = ['כל חתונה היא סיפור', 'היום המאושר בחייכם', 'להגשים את החלום', 'חוויה בלתי נשכחת', 'מהפגישה הראשונה ועד הרגע האחרון'];

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

async function writeWithClaude(f: AboutFacts) {
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const where = regionText(f.regions);
  const angle = CATEGORY_ANGLE[f.categorySlug];
  const facts = [
    `שם העסק: ${f.businessName}`,
    `תחום: ${f.categoryLabel}`,
    where ? `אזור שירות: ${where}` : '',
    f.notes ? `מה הספק כתב על עצמו (במילים שלו):\n${f.notes}` : 'הספק לא כתב פרטים נוספים.',
  ]
    .filter(Boolean)
    .join('\n');
  const brief = [
    `טון: ${TONE_GUIDE[f.tone]}`,
    `פתיחה: ${pick(OPENINGS)}`,
    `מבנה: ${pick(SHAPES)}`,
    angle ? `במה זוגות מתעניינים בתחום הזה: ${angle}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const previous = f.previous?.trim()
    ? `\n\nזה הנוסח שהספק כבר קיבל ורוצה במקומו נוסח אחר. כתבו נוסח שונה באמת: פתיחה אחרת, מבנה אחר ומילים אחרות, בלי לחזור על משפטים ממנו:\n<previous>\n${f.previous.trim()}\n</previous>`
    : '';

  const response = await client.beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 1500,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system:
      'את/ה כותב/ת טקסט "אודות" לעמוד עסק של ספק חתונות באפליקציה שבה זוגות מחפשים ספקים. כותבים בעברית טבעית, כמו שבעל העסק היה כותב בעצמו ביום טוב. ' +
      'השתמשו כמה שיותר במילים, בפרטים ובביטויים של הספק עצמו: מה שהוא כתב הוא הלב של הטקסט. ' +
      'כתבו בגוף ראשון: ביחיד אם הספק כתב על עצמו ביחיד, אחרת ברבים ("אנחנו"). פנו אל הזוג ב"אתם". ' +
      'השתמשו רק בעובדות שנמסרו: אל תמציאו מחירים, פרסים, שנות ניסיון, מספרים, שמות לקוחות או שירותים שלא הוזכרו. ' +
      `הימנעו מקלישאות כמו: ${CLICHES.map((c) => `"${c}"`).join(', ')}. ` +
      'בלי אימוג׳י, בלי כותרת, בלי מירכאות ובלי רשימות. החזירו רק את הטקסט עצמו.',
    messages: [{ role: 'user', content: `${facts}\n\n${brief}${previous}\n\nכתבו את טקסט האודות.` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('refused');
  const text = response.content
    .filter((b): b is Extract<(typeof response.content)[number], { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  if (text.length < 20) throw new Error('empty about text');
  return text.slice(0, 4000);
}

// ---------- templates (no API key, or the API failed) ----------

type TemplateFacts = { name: string; field: string; where: string; notes: string };
type Template = (t: TemplateFacts) => string[];

/** Each returns paragraphs; empty strings are dropped. Several per tone, so vendors don't all sound the same. */
const TEMPLATES: Record<AboutTone, Template[]> = {
  warm: [
    ({ name, field, where, notes }) => [
      `אנחנו ${name}, ${field}${where ? ` ${where}` : ''}. ${notes}`,
      'אנחנו אוהבים להכיר כל זוג לפני האירוע, להבין מה חשוב לכם ולבנות יחד משהו שמרגיש בדיוק כמוכם. נשמח לשמוע עליכם, שלחו לנו הודעה כאן באפליקציה.',
    ],
    ({ name, field, where, notes }) => [
      `מאחורי ${name} עומדת אהבה גדולה לחתונות ולאנשים שמתחתנים בהן. ${notes} ${field}${where ? ` ${where}` : ''}, עם יחס אישי מהשיחה הראשונה ועד סוף הערב.`,
      'ספרו לנו על החתונה שלכם, ונחזור אליכם עם כל הפרטים.',
    ],
    ({ name, field, where, notes }) => [
      `ביום החתונה אתם צריכים לדעת שמישהו דואג לכם באמת. זה מה שאנחנו עושים ב־${name}: ${field}${where ? ` ${where}` : ''}. ${notes} נשמח להכיר אתכם, כתבו לנו ונקבע שיחה.`,
    ],
  ],
  pro: [
    ({ name, field, where, notes }) => [
      `${name}: ${field}${where ? ` ${where}` : ''}. ${notes} העבודה מסודרת: שיחת היכרות, הצעה ברורה ותיאום מלא עד יום האירוע. לפרטים ולבדיקת זמינות, שלחו הודעה.`,
    ],
    ({ name, field, where, notes }) => [
      `${field}${where ? ` ${where}` : ''}. ${name}. ${notes}`,
      'מה חשוב לנו: זמינות, עמידה בזמנים ותקשורת ברורה לאורך כל הדרך. שלחו לנו את תאריך החתונה ונחזור אליכם עם הצעה.',
    ],
    ({ name, field, where, notes }) => [
      `מחפשים ${field}${where ? ` ${where}` : ''}? ב־${name} אנחנו מקפידים על תיאום מראש, על לוח זמנים מדויק ועל תשובות מהירות. ${notes} כתבו לנו כאן ונשלח את כל הפרטים.`,
    ],
  ],
  light: [
    ({ name, field, where, notes }) => [
      `היי, אנחנו ${name}! ${field}${where ? ` ${where}` : ''}. ${notes} אנחנו כאן כדי שתיהנו מכל רגע ותשאירו לנו את הדאגות.`,
      'יש לכם תאריך? שלחו הודעה ובואו נדבר.',
    ],
    ({ name, field, where, notes }) => [
      `חתונה בלי לחץ? זה בדיוק מה שאנחנו אוהבים. ${name}, ${field}${where ? ` ${where}` : ''}. ${notes} כתבו לנו כאן, נשמח להכיר!`,
    ],
    ({ name, field, where, notes }) => [
      `${name} זה ${field}${where ? ` ${where}` : ''}, עם הרבה אנרגיה וחיוך. ${notes}`,
      'אנחנו מקשיבים, זורמים איתכם ומגיעים מוכנים. קפצו להודעה וספרו לנו מה אתם מתכננים.',
    ],
  ],
};

function render(template: Template, t: TemplateFacts) {
  return template(t)
    .map((p) => p.replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

function writeFromTemplate(f: AboutFacts) {
  const notes = f.notes.trim().replace(/[.\s]+$/, '');
  const t: TemplateFacts = {
    name: f.businessName.trim(),
    field: f.categoryLabel,
    where: regionText(f.regions),
    notes: notes ? `${notes}.` : '',
  };
  const templates = TEMPLATES[f.tone];
  // Same vendor + tone → same start; "נוסח אחר" moves on to the next template.
  const start = createHash('sha256').update(`${f.seed}:${f.tone}`).digest().readUInt32BE(0) % templates.length;
  const texts = templates.map((template) => render(template, t));
  const previous = f.previous?.trim() ?? '';
  const shown = previous ? texts.findIndex((text) => sameText(text, previous)) : -1;
  return texts[shown >= 0 ? (shown + 1) % texts.length : start]!;
}
