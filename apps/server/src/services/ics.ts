/**
 * iCalendar (RFC 5545) output for the vendor calendar: the private subscription feed (Apple /
 * Google / Outlook) and the single-event download.
 *
 * - Every content line ends with CRLF, including the last one.
 * - Lines are folded at 75 octets, never inside a UTF-8 character (Hebrew is 2 octets a letter).
 * - TEXT values escape \ ; , and newlines (CR, LF and CRLF all become \n).
 * - Timed entries use UTC ("Z") times. An entry that runs from local midnight to local midnight
 *   in Israel is an all-day event (VALUE=DATE, end date exclusive).
 */
import type { CalendarEntryDTO } from '@soon/shared';

import { APP_TIME_ZONE } from './availability';

/** Escape a TEXT value (SUMMARY, LOCATION, DESCRIPTION, X-WR-CALNAME). */
export function icsText(s: string) {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[\\;,]/g, (c) => `\\${c}`)
    .replace(/\n/g, '\\n');
}

/** UTC DATE-TIME: 20270310T160000Z. */
export const icsUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Fold one content line to at most 75 octets per physical line (continuations start with a space). */
export function foldLine(line: string): string {
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (size + n > limit) {
      parts.push(cur);
      cur = '';
      size = 0;
      limit = 74; // the leading space of a continuation line is one octet
    }
    cur += ch;
    size += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

/** The whole document: drops empty lines, folds, CRLF after every line. */
export function icsDocument(lines: (string | null | false | undefined)[]) {
  return `${lines
    .filter((l): l is string => Boolean(l))
    .map(foldLine)
    .join('\r\n')}\r\n`;
}

const localParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Israeli local date (YYYYMMDD) and whether the instant is exactly local midnight. */
function local(d: Date) {
  const p = Object.fromEntries(localParts.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}${p.month}${p.day}`, midnight: p.hour === '00' && p.minute === '00' && d.getUTCSeconds() === 0 };
}

/** DTSTART / DTEND lines: all-day (VALUE=DATE) for midnight-to-midnight entries, else UTC times. */
export function icsWhen(startsAt: string, endsAt: string): string[] {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const ls = local(s);
  const le = local(e);
  if (ls.midnight && le.midnight && le.date > ls.date) return [`DTSTART;VALUE=DATE:${ls.date}`, `DTEND;VALUE=DATE:${le.date}`];
  return [`DTSTART:${icsUtc(s)}`, `DTEND:${icsUtc(e)}`];
}

/** One VEVENT for a calendar entry. `stamp` is DTSTAMP (the time the feed was made). */
export function icsEvent(
  e: Pick<CalendarEntryDTO, 'id' | 'startsAt' | 'endsAt' | 'location' | 'status'>,
  { stamp, summary, description }: { stamp: string; summary: string; description?: string | null },
): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${e.id}@soon`,
    `DTSTAMP:${stamp}`,
    ...icsWhen(e.startsAt, e.endsAt),
    `SUMMARY:${icsText(summary)}`,
    e.location ? `LOCATION:${icsText(e.location)}` : '',
    description ? `DESCRIPTION:${icsText(description)}` : '',
    `STATUS:${e.status === 'pending' ? 'TENTATIVE' : 'CONFIRMED'}`,
    `TRANSP:${e.status === 'available' ? 'TRANSPARENT' : 'OPAQUE'}`,
    'END:VEVENT',
  ];
}
