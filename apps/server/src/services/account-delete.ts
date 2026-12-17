/**
 * Self-service account deletion (App Store 5.1.1(v), Google Play account-deletion policy).
 *
 * One transaction, the same order as the admin resets (services/admin-reset.ts):
 *  - the user's weddings where nobody else is a member, with everything they own, and the
 *    vendor-side rows that point at them (leads, calendar entries). A wedding shared with a
 *    partner stays; only this user's membership goes (FK cascade on the user).
 *  - the businesses the user owns, with everything they own. Couples' budget lines keep the
 *    business name.
 *  - the user (sessions, sign-in accounts, memberships, sent messages cascade).
 * Uploaded files in object storage are not deleted (same as the admin resets).
 */
import { sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import { db } from '../db';
import { deleteCalendarEntry } from '../routes/google-calendar';

export async function deleteOwnAccount(userId: string, log: FastifyBaseLogger) {
  let googleEntries: { id: string; vendor_id: string }[] = [];
  const deleted = await db.transaction(async (tx) => {
    await tx.execute(sql`
      create temp table del_weddings on commit drop as
      select m.wedding_id as id from wedding_member m
      where m.user_id = ${userId}
        and not exists (select 1 from wedding_member o where o.wedding_id = m.wedding_id and o.user_id <> ${userId})`);
    await tx.execute(sql`
      create temp table del_vendors on commit drop as
      select v.id from vendor v where v.owner_user_id = ${userId}`);
    await tx.execute(sql`
      create temp table del_leads on commit drop as
      select l.id from lead l where l.wedding_id in (select id from del_weddings)`);
    await tx.execute(sql`
      create temp table del_entries on commit drop as
      select a.id, a.vendor_id from availability_entry a
      where a.wedding_id in (select id from del_weddings) or a.lead_id in (select id from del_leads)`);
    await tx.execute(sql`
      create temp table del_reviews on commit drop as
      select r.id from review r
      where r.wedding_id in (select id from del_weddings) or r.vendor_id in (select id from del_vendors)`);

    const res = await tx.execute<{ weddings: number; vendors: number }>(sql`
      select (select count(*)::int from del_weddings) as weddings, (select count(*)::int from del_vendors) as vendors`);

    // Entries already pushed to another vendor's Google calendar: removed there after commit.
    googleEntries = (
      await tx.execute<{ id: string; vendor_id: string }>(sql`
        select e.id, e.vendor_id from del_entries e
        where e.vendor_id not in (select id from del_vendors)
          and exists (select 1 from vendor_google_calendar g where g.vendor_id = e.vendor_id and g.refresh_token is not null)`)
    ).rows;

    // Vendor-side rows first: a lead whose wedding is deleted would lose its client (lead_has_client_ck).
    await tx.execute(sql`delete from availability_entry where id in (select id from del_entries)`);
    await tx.execute(sql`delete from lead where id in (select id from del_leads)`);
    await tx.execute(sql`
      update budget_item b set vendor_name = v.business_name
      from vendor v
      where b.vendor_id = v.id and v.id in (select id from del_vendors) and b.vendor_name is null`);
    // Audit-log rows about what is deleted (no FK, so clean them by id).
    await tx.execute(sql`
      delete from admin_action
      where (target_type = 'user' and target_id = ${userId})
        or (target_type = 'vendor' and target_id in (select id::text from del_vendors))
        or (target_type = 'review' and target_id in (select id::text from del_reviews))`);
    await tx.execute(sql`delete from premium_site_purchase where wedding_id in (select id from del_weddings)`);
    await tx.execute(sql`delete from wedding where id in (select id from del_weddings)`);
    await tx.execute(sql`delete from vendor where id in (select id from del_vendors)`);
    await tx.execute(sql`delete from "user" where id = ${userId}`);
    return res.rows[0] ?? { weddings: 0, vendors: 0 };
  });

  log.info({ userId, ...deleted }, 'account deleted by its owner');
  if (googleEntries.length) {
    void (async () => {
      for (const e of googleEntries) await deleteCalendarEntry(e.vendor_id, e.id, log);
    })();
  }
  return deleted;
}
