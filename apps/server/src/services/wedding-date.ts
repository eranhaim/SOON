/**
 * The couple changed the wedding date (SOON-011): vendors working with them must know.
 *
 * In the same transaction as the wedding update:
 * - open leads of the wedding (not lost / cancelled / completed) whose event date was the old
 *   date, or not set, move to the new date;
 * - a booked lead (or one with a held / booked calendar slot) gets a "check availability"
 *   next step due now. Its calendar entry is NOT moved: the vendor may not be free that day;
 * - every vendor thread of the wedding gets an automatic notice (message kind 'system').
 */
import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';

import type { DB } from '../db';
import { availabilityEntry, conversation, lead, message } from '../db/schema';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

/** 2027-03-05 → 5.3.2027 */
export function dayLabel(iso: string) {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

export async function applyWeddingDateChange(
  tx: Tx,
  opts: { weddingId: string; oldDate: string | null; newDate: string; byUserId: string; now?: Date },
) {
  const { weddingId, oldDate, newDate, byUserId } = opts;
  const now = opts.now ?? new Date();
  if (oldDate === newDate) return { leads: 0, flagged: 0, threads: 0 };
  const label = dayLabel(newDate);

  const moved = await tx
    .update(lead)
    .set({ eventDate: newDate })
    .where(
      and(
        eq(lead.weddingId, weddingId),
        notInArray(lead.status, ['lost', 'cancelled', 'completed']),
        oldDate ? or(isNull(lead.eventDate), eq(lead.eventDate, oldDate)) : isNull(lead.eventDate),
      ),
    )
    .returning({ id: lead.id, status: lead.status });

  // Booked work (status, or a booked / held slot in the vendor's calendar): ask to check the new day.
  const ids = moved.map((l) => l.id);
  let flagged: string[] = [];
  if (ids.length) {
    const withSlot = await tx
      .selectDistinct({ id: availabilityEntry.leadId })
      .from(availabilityEntry)
      .where(and(inArray(availabilityEntry.leadId, ids), inArray(availabilityEntry.status, ['booked', 'pending'])));
    const slot = new Set(withSlot.map((r) => r.id));
    flagged = moved.filter((l) => l.status === 'booked' || slot.has(l.id)).map((l) => l.id);
    if (flagged.length) {
      await tx
        .update(lead)
        .set({ nextAction: `תאריך החתונה השתנה ל-${label} — לבדוק זמינות ולעדכן ביומן`, nextActionAt: now })
        .where(inArray(lead.id, flagged));
    }
  }

  const threads = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(eq(conversation.weddingId, weddingId));
  if (threads.length) {
    await tx.insert(message).values(
      threads.map((c) => ({
        conversationId: c.id,
        senderUserId: byUserId,
        body: `הזוג עדכן את תאריך החתונה ל-${label}`,
        kind: 'system',
        createdAt: now,
      })),
    );
    // The couple wrote it, so their side has read it; the vendor sees it as new.
    await tx
      .update(conversation)
      .set({ lastMessageAt: now, weddingReadAt: now })
      .where(inArray(conversation.id, threads.map((c) => c.id)));
  }
  return { leads: ids.length, flagged: flagged.length, threads: threads.length };
}

/** The wedding's current date, locked until the transaction ends (two saves at once stay ordered). */
export async function lockWeddingDate(tx: Tx, weddingId: string): Promise<string | null> {
  const rows = await tx.execute<{ wedding_date: string | null }>(
    sql`select wedding_date::text as wedding_date from wedding where id = ${weddingId} for update`,
  );
  return rows.rows[0]?.wedding_date ?? null;
}
