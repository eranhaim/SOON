/**
 * What a vendor should do next with each client, from real data only: unanswered messages,
 * the vendor's own reminder, payments due, the event date, a new inquiry nobody answered.
 */
import { ACTIVE_LEAD_STATUSES, daysBetween, formatAgorot, isoDateOf, todayIso, type LeadListItem } from '@soon/shared';

import { formatDayDots } from './dates';

export type AttentionKind = 'reply' | 'reminder' | 'payment' | 'receipt' | 'event' | 'new' | 'scheduled';

export type Attention = {
  kind: AttentionKind;
  label: string;
  /** Needs action today (shown in "for today" and sorted first). */
  urgent: boolean;
  /** Lower comes first. */
  rank: number;
};

/** "היום" / "מחר" / "בעוד 5 ימים" / "לפני 3 ימים". */
export function relativeDays(days: number): string {
  if (days === 0) return 'היום';
  if (days === 1) return 'מחר';
  if (days === -1) return 'אתמול';
  return days > 0 ? `בעוד ${days} ימים` : `לפני ${-days} ימים`;
}

/** Days until a civil date (YYYY-MM-DD), from today in Israel. */
export const daysUntil = (iso: string) => daysBetween(todayIso(), iso.slice(0, 10));

/** The most pressing reason to act on a client, or null when nothing is pending. */
export function attentionFor(l: LeadListItem): Attention | null {
  const active = ACTIVE_LEAD_STATUSES.includes(l.status);
  if (l.awaitingReply && l.status !== 'lost' && l.status !== 'cancelled') {
    return {
      kind: 'reply',
      label: l.unread > 1 ? `${l.unread} הודעות מחכות לתשובה` : 'מחכים לתשובה שלך',
      urgent: true,
      rank: 0,
    };
  }
  if (!active && l.status !== 'completed') return null;

  if (l.nextActionAt && active) {
    const d = daysUntil(isoDateOf(l.nextActionAt));
    if (d <= 0) {
      return {
        kind: 'reminder',
        label: `${l.nextAction ?? 'תזכורת'}${d < 0 ? ` (באיחור של ${-d} ימים)` : ''}`,
        urgent: true,
        rank: 1,
      };
    }
  }
  if (l.nextPayment) {
    const d = daysUntil(l.nextPayment.dueDate);
    if (d <= 7) {
      const amount = formatAgorot(l.nextPayment.amountAgorot);
      return {
        kind: 'payment',
        label: d < 0 ? `${l.nextPayment.title} ${amount} באיחור של ${-d} ימים` : `${l.nextPayment.title} ${amount} לגבייה ${relativeDays(d)}`,
        urgent: d <= 0,
        rank: 2,
      };
    }
  }
  // On the event day and the day after: a gentle prompt to issue the receipt (the dashboard
  // asks again from day 3). The server only sets needsReceipt when the vendor wants these.
  if (l.needsReceipt && l.eventDate) {
    const d = daysUntil(l.eventDate);
    if (d === 0 || d === -1) {
      return {
        kind: 'receipt',
        label: d === 0 ? 'האירוע היום · אחרי התשלום, להוציא קבלה' : 'האירוע היה אתמול · להוציא קבלה',
        urgent: true,
        rank: 2.5,
      };
    }
  }
  if (l.eventDate && (l.status === 'booked' || l.status === 'proposal' || l.status === 'meeting')) {
    const d = daysUntil(l.eventDate);
    if (d >= 0 && d <= 14) {
      return { kind: 'event', label: d === 0 ? 'האירוע היום' : `האירוע ${relativeDays(d)}`, urgent: d <= 2, rank: 3 };
    }
  }
  if (l.status === 'new') {
    return { kind: 'new', label: 'פנייה חדשה, עוד לא חזרת אליהם', urgent: true, rank: 4 };
  }
  if (l.nextAction && active) {
    return {
      kind: 'scheduled',
      label: l.nextActionAt ? `${l.nextAction} · ${formatDayDots(isoDateOf(l.nextActionAt))}` : l.nextAction,
      urgent: false,
      rank: 5,
    };
  }
  return null;
}

/** "14.06.2027 · בעוד 197 ימים" — the countdown only for future dates within a year. */
export function eventDateLine(iso: string | null): string {
  if (!iso) return 'בלי תאריך';
  const d = daysUntil(iso);
  return d >= 0 && d <= 365 ? `${formatDayDots(iso)}, ${relativeDays(d)}` : formatDayDots(iso);
}
