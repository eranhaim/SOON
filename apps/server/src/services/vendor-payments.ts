/**
 * Payments a vendor reports in the CRM flow into the couple's budget (spec §7.2, §13).
 *
 * The vendor's lead_payment is the one record of the money. When it is paid and the lead belongs
 * to a registered couple, a read-only wedding_payment (lead_payment_id) mirrors it on the budget
 * line of that vendor, so the line's "שולם" goes up. Editing the report updates the mirror;
 * un-paying or deleting it removes the mirror (deletes also cascade in the DB).
 */
import { and, eq, isNull } from 'drizzle-orm';

import { budgetCategoryForVendor, budgetCategoryLabel } from '@soon/shared';

import type { DB } from '../db';
import { budgetItem, lead, leadPayment, vendor, weddingPayment } from '../db/schema';
import { isUniqueViolation } from '../http';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

/** Israeli calendar day → the instant stored in paid_at (midday, so the day never shifts). */
export const paidOnToInstant = (day: string) => new Date(`${day}T12:00:00+02:00`);

/**
 * The couple's budget line for this vendor: the line already linked to the vendor, else the
 * (unlinked) line of the vendor's category, which then gets linked; else a new line.
 */
async function budgetLineFor(tx: Tx, weddingId: string, v: { id: string; name: string; categorySlug: string }, quoted: number | null) {
  const [linked] = await tx
    .select({ id: budgetItem.id, actual: budgetItem.actualAgorot })
    .from(budgetItem)
    .where(and(eq(budgetItem.weddingId, weddingId), eq(budgetItem.vendorId, v.id)))
    .limit(1);
  if (linked) {
    // The agreed price, when the couple did not write one yet.
    if (linked.actual == null && quoted != null) await tx.update(budgetItem).set({ actualAgorot: quoted }).where(eq(budgetItem.id, linked.id));
    return linked.id;
  }

  const category = budgetCategoryForVendor(v.categorySlug);
  if (category !== 'other') {
    const [line] = await tx
      .update(budgetItem)
      .set({ vendorId: v.id })
      .where(and(eq(budgetItem.weddingId, weddingId), eq(budgetItem.category, category), isNull(budgetItem.vendorId)))
      .returning({ id: budgetItem.id, actual: budgetItem.actualAgorot });
    if (line) {
      if (line.actual == null && quoted != null) await tx.update(budgetItem).set({ actualAgorot: quoted }).where(eq(budgetItem.id, line.id));
      return line.id;
    }
  }

  const values = { weddingId, vendorId: v.id, actualAgorot: quoted };
  try {
    // A savepoint, so a unique hit does not abort the outer transaction.
    return await tx.transaction(async (sp) => {
      const [row] = await sp
        .insert(budgetItem)
        .values({ ...values, category, title: category === 'other' ? v.name : budgetCategoryLabel(category) })
        .returning({ id: budgetItem.id });
      return row!.id;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // The category line exists and belongs to another vendor: a separate "other" line.
    const [row] = await tx.insert(budgetItem).values({ ...values, category: 'other', title: v.name }).returning({ id: budgetItem.id });
    return row!.id;
  }
}

/** Brings the couple's mirror of one lead payment in line with it. Call inside a transaction. */
export async function syncReportedPayment(tx: Tx, leadPaymentId: string) {
  const [p] = await tx
    .select({
      title: leadPayment.title,
      amount: leadPayment.amountAgorot,
      paidAt: leadPayment.paidAt,
      weddingId: lead.weddingId,
      quoted: lead.quotedPriceAgorot,
      vendorId: vendor.id,
      vendorName: vendor.businessName,
      categorySlug: vendor.categorySlug,
    })
    .from(leadPayment)
    .innerJoin(lead, eq(lead.id, leadPayment.leadId))
    .innerJoin(vendor, eq(vendor.id, lead.vendorId))
    .where(eq(leadPayment.id, leadPaymentId));

  if (!p || !p.weddingId || !p.paidAt) {
    await tx.delete(weddingPayment).where(eq(weddingPayment.leadPaymentId, leadPaymentId));
    return;
  }

  const [mirror] = await tx
    .select({ id: weddingPayment.id })
    .from(weddingPayment)
    .where(eq(weddingPayment.leadPaymentId, leadPaymentId));
  const fields = { title: p.title, amountAgorot: p.amount, paidAt: p.paidAt, dueDate: null };
  if (mirror) {
    await tx.update(weddingPayment).set(fields).where(eq(weddingPayment.id, mirror.id));
    return;
  }
  const budgetItemId = await budgetLineFor(tx, p.weddingId, { id: p.vendorId, name: p.vendorName, categorySlug: p.categorySlug }, p.quoted);
  await tx.insert(weddingPayment).values({ ...fields, weddingId: p.weddingId, budgetItemId, leadPaymentId });
}
