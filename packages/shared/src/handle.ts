/**
 * Couple handle: a short public username ("dana-yoav-4821") the couple shares with vendors,
 * so a vendor can find exactly that couple. Lowercase latin letters, digits and single hyphens.
 */

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 30;
/** Starts with a letter, ends with a letter or digit, no double hyphens. */
export const HANDLE_RE = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){2,29}$/;
export const HANDLE_RULES_HE = 'שם משתמש: 3–30 תווים באנגלית, ספרות ומקף, שמתחיל באות';

export const isValidHandle = (s: string) => HANDLE_RE.test(s);

/** What a person types ("@Dana-Yoav-4821 ") → the stored form ("dana-yoav-4821"). */
export const normalizeHandle = (s: string) => s.trim().replace(/^@+/, '').toLowerCase();

const FINAL: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };

/** Rough Hebrew → latin, good enough for a readable default (the couple can edit it). */
function transliterate(name: string): string {
  const chars = [...name.trim().toLowerCase()];
  let out = '';
  chars.forEach((raw, i) => {
    const prev = chars[i - 1];
    const next = chars[i + 1];
    const isHeb = (c?: string) => !!c && c >= 'א' && c <= 'ת';
    const start = !isHeb(prev);
    const end = !isHeb(next);
    const c = FINAL[raw] ?? raw;
    const finalForm = raw in FINAL;
    switch (c) {
      case 'א':
        // Before ו / י the vowel comes from them ("אורי" → ori).
        out += next === 'ו' || next === 'י' ? '' : 'a';
        break;
      case 'ב':
        out += start ? 'b' : 'v';
        break;
      case 'ג':
        out += 'g';
        break;
      case 'ד':
        out += 'd';
        break;
      case 'ה':
        out += end ? 'a' : 'h';
        break;
      case 'ו':
        if (start || next === 'ו') out += 'v';
        else if (prev !== 'ו') out += 'o';
        break;
      case 'ז':
        out += 'z';
        break;
      case 'ח':
        out += 'ch';
        break;
      case 'ט':
      case 'ת':
        out += 't';
        break;
      case 'י':
        if (start || next === 'י') out += 'y';
        else if (prev !== 'י') out += 'i';
        break;
      case 'כ':
        out += start && !finalForm ? 'k' : 'ch';
        break;
      case 'ל':
        out += 'l';
        break;
      case 'מ':
        out += 'm';
        break;
      case 'נ':
        out += 'n';
        break;
      case 'ס':
        out += 's';
        break;
      case 'ע':
        out += next === 'ו' || next === 'י' ? '' : 'a';
        break;
      case 'פ':
        out += start && !finalForm ? 'p' : 'f';
        break;
      case 'צ':
        out += 'tz';
        break;
      case 'ק':
        out += 'k';
        break;
      case 'ר':
        out += 'r';
        break;
      case 'ש':
        out += 'sh';
        break;
      default:
        out += /[a-z0-9]/.test(c) ? c : '-';
    }
  });
  return out
    .replace(/([aeiou])\1+/g, '$1')
    .replace(/-+/g, '-')
    .replace(/^[-0-9]+|-+$/g, '')
    .slice(0, 10)
    .replace(/-+$/, '');
}

/** "דנה", "יואב" → "dna-yoav" (no number yet). Falls back to "couple". */
export function handleBase(partner1: string, partner2: string): string {
  const parts = [transliterate(partner1), transliterate(partner2)].filter(Boolean);
  const base = parts.join('-').slice(0, HANDLE_MAX - 5).replace(/-+$/, '');
  return base.length >= 2 ? base : 'couple';
}

/** A candidate handle: base + a short random number ("dna-yoav-4821"). */
export function handleCandidate(partner1: string, partner2: string, digits = 4): string {
  const n = Math.floor(10 ** (digits - 1) + Math.random() * 9 * 10 ** (digits - 1));
  return `${handleBase(partner1, partner2)}-${n}`;
}
