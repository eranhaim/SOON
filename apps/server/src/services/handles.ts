/**
 * Couple handles (public usernames vendors look couples up by). Every wedding gets one:
 * at creation, and existing / seeded weddings at startup (backfillWeddingHandles).
 */
import { and, eq, isNull } from 'drizzle-orm';

import { handleCandidate } from '@soon/shared';

import { db } from '../db';
import { wedding } from '../db/schema';
import { isUniqueViolation } from '../http';

async function taken(handle: string) {
  return (await db.$count(wedding, eq(wedding.handle, handle))) > 0;
}

/** A free handle from the partners' names plus a short number ("dna-yoav-4821"). */
export async function freeHandle(partner1: string, partner2: string): Promise<string> {
  for (let i = 0; i < 12; i++) {
    // Mostly 4 digits; longer numbers if the name is very common.
    const candidate = handleCandidate(partner1, partner2, i < 6 ? 4 : 6);
    if (!(await taken(candidate))) return candidate;
  }
  return handleCandidate(partner1, partner2, 9);
}

/** Gives the wedding a handle if it has none. Returns the handle. */
export async function ensureHandle(w: { id: string; partner1Name: string; partner2Name: string; handle: string | null }) {
  if (w.handle) return w.handle;
  for (let attempt = 0; attempt < 5; attempt++) {
    const handle = await freeHandle(w.partner1Name, w.partner2Name);
    try {
      const [row] = await db
        .update(wedding)
        .set({ handle })
        .where(and(eq(wedding.id, w.id), isNull(wedding.handle)))
        .returning({ handle: wedding.handle });
      if (row) return row.handle!;
      // Someone else filled it meanwhile.
      const [cur] = await db.select({ handle: wedding.handle }).from(wedding).where(eq(wedding.id, w.id));
      return cur?.handle ?? null;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return null;
}

/** Fills missing handles (weddings created before handles existed, demo seeds). Returns how many. */
export async function backfillWeddingHandles(): Promise<number> {
  const rows = await db
    .select({ id: wedding.id, partner1Name: wedding.partner1Name, partner2Name: wedding.partner2Name, handle: wedding.handle })
    .from(wedding)
    .where(isNull(wedding.handle));
  for (const w of rows) await ensureHandle(w);
  return rows.length;
}
