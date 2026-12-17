/**
 * Admin testing tools: wipe all couples or all vendors (database rows only).
 *
 * Each reset runs in one transaction. The rows to delete are first collected in temp tables
 * (dropped on commit), then removed parent-first so the FK cascades take the children:
 *  - wedding → invites, members, categories, conversations (→ messages), saved vendors,
 *    boards (→ items), songs, tasks, budget (→ payments), guests, events, reviews (→ reports),
 *    couple chats (→ messages), site, blessings, gifts, animated-site purchases.
 *  - vendor → regions, media, packages, FAQ, leads (→ payments), calendar, conversations
 *    (→ messages), saved-vendor rows, expenses, documents, reviews (→ reports), daily stats,
 *    payment method, charges, Google calendar link.
 *  - user → sessions, accounts, wedding memberships, sent messages.
 * Admin accounts (role 'admin' or an ADMIN_EMAILS address), categories, templates and app
 * settings are never touched. Uploaded files in object storage are not deleted.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import { db, type DB } from '../db';
import { env } from '../env';
import { deleteCalendarEntry } from '../routes/google-calendar';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

/** Row counts per kind (users, weddings, guests, leads…). The admin settings page labels them. */
export type AdminResetResultDTO = { ok: true; deleted: Record<string, number> };

/** `and the user is not an admin` (role or ADMIN_EMAILS). `u` is the "user" alias. */
function notAdmin(): SQL {
  const emails = env.ADMIN_EMAILS;
  return sql`u.role is distinct from 'admin'${
    emails.length ? sql` and lower(u.email) not in (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})` : sql``
  }`;
}

async function counts(tx: Tx, query: SQL): Promise<Record<string, number>> {
  const res = await tx.execute<Record<string, number>>(query);
  const row = res.rows[0] ?? {};
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
}

async function logAction(tx: Tx, adminUserId: string, action: string, deleted: Record<string, number>) {
  await tx.execute(sql`
    insert into admin_action (admin_user_id, action, target_type, target_id, reason)
    values (${adminUserId}, ${action}, 'platform', 'all', ${JSON.stringify(deleted)})`);
}

/**
 * Delete every couple: users with role 'couple', every wedding with a couple member (or with no
 * members at all), everything those weddings own, and the vendor-side rows that point at them
 * (leads, calendar entries / match-call bookings).
 */
export async function resetCouples(adminUserId: string, log: FastifyBaseLogger): Promise<AdminResetResultDTO> {
  let googleEntries: { id: string; vendor_id: string }[] = [];
  const deleted = await db.transaction(async (tx) => {
    await tx.execute(sql`
      create temp table reset_users on commit drop as
      select u.id from "user" u where u.role = 'couple' and ${notAdmin()}`);
    await tx.execute(sql`
      create temp table reset_weddings on commit drop as
      select w.id from wedding w
      where exists (select 1 from wedding_member m join reset_users r on r.id = m.user_id where m.wedding_id = w.id)
        or not exists (select 1 from wedding_member m where m.wedding_id = w.id)`);
    await tx.execute(sql`
      create temp table reset_leads on commit drop as
      select l.id from lead l where l.wedding_id in (select id from reset_weddings)`);
    await tx.execute(sql`
      create temp table reset_entries on commit drop as
      select a.id, a.vendor_id from availability_entry a
      where a.wedding_id in (select id from reset_weddings) or a.lead_id in (select id from reset_leads)`);
    await tx.execute(sql`
      create temp table reset_reviews on commit drop as
      select r.id from review r where r.wedding_id in (select id from reset_weddings)`);

    const n = await counts(
      tx,
      sql`select
        (select count(*) from reset_users) as users,
        (select count(*) from reset_weddings) as weddings,
        (select count(*) from guest where wedding_id in (select id from reset_weddings)) as guests,
        (select count(*) from task where wedding_id in (select id from reset_weddings)) as tasks,
        (select count(*) from budget_item where wedding_id in (select id from reset_weddings)) as budget_items,
        (select count(*) from saved_vendor where wedding_id in (select id from reset_weddings)) as saved_vendors,
        (select count(*) from board where wedding_id in (select id from reset_weddings)) as boards,
        (select count(*) from wedding_site where wedding_id in (select id from reset_weddings)) as sites,
        (select count(*) from wedding_gift where wedding_id in (select id from reset_weddings)) as gifts,
        (select count(*) from premium_site_purchase where wedding_id in (select id from reset_weddings)) as premium_sites,
        (select count(*) from conversation where wedding_id in (select id from reset_weddings)) as conversations,
        (select count(*) from message where conversation_id in
          (select id from conversation where wedding_id in (select id from reset_weddings))) as messages,
        (select count(*) from couple_chat where wedding_a_id in (select id from reset_weddings)
          or wedding_b_id in (select id from reset_weddings)) as couple_chats,
        (select count(*) from reset_reviews) as reviews,
        (select count(*) from reset_leads) as leads,
        (select count(*) from reset_entries) as calendar_entries,
        (select count(*) from session where user_id in (select id from reset_users)) as sessions`,
    );

    // Calendar entries already pushed to a vendor's Google calendar: removed there after commit.
    googleEntries = (
      await tx.execute<{ id: string; vendor_id: string }>(sql`
        select e.id, e.vendor_id from reset_entries e
        where exists (select 1 from vendor_google_calendar g where g.vendor_id = e.vendor_id and g.refresh_token is not null)`)
    ).rows;

    // Vendor-side rows first: a lead whose wedding is deleted would lose its client (lead_has_client_ck).
    await tx.execute(sql`delete from availability_entry where id in (select id from reset_entries)`);
    await tx.execute(sql`delete from lead where id in (select id from reset_leads)`);
    // Audit-log rows about the deleted users / reviews (no FK, so clean them by id).
    await tx.execute(sql`
      delete from admin_action
      where (target_type = 'user' and target_id in (select id from reset_users))
        or (target_type = 'review' and target_id in (select id::text from reset_reviews))`);
    // Explicit (the wedding FK cascade would also take them): animated-site purchases.
    await tx.execute(sql`delete from premium_site_purchase where wedding_id in (select id from reset_weddings)`);
    await tx.execute(sql`delete from wedding where id in (select id from reset_weddings)`);
    await tx.execute(sql`delete from "user" where id in (select id from reset_users)`);
    await logAction(tx, adminUserId, 'reset.couples', n);
    return n;
  });

  if (googleEntries.length) {
    void (async () => {
      for (const e of googleEntries) await deleteCalendarEntry(e.vendor_id, e.id, log);
    })();
  }
  return { ok: true, deleted };
}

/**
 * Delete every vendor: users with role 'vendor' and every vendor business not owned by an admin,
 * with everything the business owns. Couples' own rows that only mention the vendor stay
 * (budget lines keep the business name, board pictures and couple events lose the link).
 */
export async function resetVendors(adminUserId: string, onlyVendorId?: string): Promise<AdminResetResultDTO> {
  // One vendor (admin "delete vendor"): that business and its owner's vendor account only.
  const oneVendor = onlyVendorId ? sql` and v.id = ${onlyVendorId}` : sql``;
  const oneUser = onlyVendorId ? sql` and u.id in (select owner_user_id from vendor where id = ${onlyVendorId})` : sql``;
  const deleted = await db.transaction(async (tx) => {
    await tx.execute(sql`
      create temp table reset_users on commit drop as
      select u.id from "user" u where u.role = 'vendor' and ${notAdmin()}${oneUser}`);
    await tx.execute(sql`
      create temp table reset_vendors on commit drop as
      select v.id from vendor v join "user" u on u.id = v.owner_user_id where ${notAdmin()}${oneVendor}`);
    await tx.execute(sql`
      create temp table reset_reviews on commit drop as
      select r.id from review r where r.vendor_id in (select id from reset_vendors)`);

    const n = await counts(
      tx,
      sql`select
        (select count(*) from reset_users) as users,
        (select count(*) from reset_vendors) as vendors,
        (select count(*) from vendor_media where vendor_id in (select id from reset_vendors)) as media,
        (select count(*) from vendor_package where vendor_id in (select id from reset_vendors)) as packages,
        (select count(*) from vendor_faq where vendor_id in (select id from reset_vendors)) as faqs,
        (select count(*) from lead where vendor_id in (select id from reset_vendors)) as leads,
        (select count(*) from availability_entry where vendor_id in (select id from reset_vendors)) as calendar_entries,
        (select count(*) from conversation where vendor_id in (select id from reset_vendors)) as conversations,
        (select count(*) from message where conversation_id in
          (select id from conversation where vendor_id in (select id from reset_vendors))) as messages,
        (select count(*) from reset_reviews) as reviews,
        (select count(*) from saved_vendor where vendor_id in (select id from reset_vendors)) as saved_vendors,
        (select count(*) from client_document where vendor_id in (select id from reset_vendors)) as documents,
        (select count(*) from vendor_expense where vendor_id in (select id from reset_vendors)) as expenses,
        (select count(*) from vendor_charge where vendor_id in (select id from reset_vendors)) as charges,
        (select count(*) from session where user_id in (select id from reset_users)) as sessions`,
    );

    // Couples' budget lines keep the vendor's name once the link is cleared (FK: set null).
    await tx.execute(sql`
      update budget_item b set vendor_name = v.business_name
      from vendor v
      where b.vendor_id = v.id and v.id in (select id from reset_vendors) and b.vendor_name is null`);
    await tx.execute(sql`
      delete from admin_action
      where (target_type = 'vendor' and target_id in (select id::text from reset_vendors))
        or (target_type = 'user' and target_id in (select id from reset_users))
        or (target_type = 'review' and target_id in (select id::text from reset_reviews))`);
    await tx.execute(sql`delete from vendor where id in (select id from reset_vendors)`);
    await tx.execute(sql`delete from "user" where id in (select id from reset_users)`);
    if (onlyVendorId) {
      await tx.execute(sql`
        insert into admin_action (admin_user_id, action, target_type, target_id, reason)
        values (${adminUserId}, 'vendor.delete', 'platform', ${onlyVendorId}, ${JSON.stringify(n)})`);
    } else await logAction(tx, adminUserId, 'reset.vendors', n);
    return n;
  });
  return { ok: true, deleted };
}

/** What a reset would delete now (shown next to the buttons). */
export async function resetStatus() {
  const res = await db.execute<{ couple_users: number; weddings: number; vendor_users: number; vendors: number }>(sql`
    select
      (select count(*)::int from "user" where role = 'couple') as couple_users,
      (select count(*)::int from wedding) as weddings,
      (select count(*)::int from "user" where role = 'vendor') as vendor_users,
      (select count(*)::int from vendor) as vendors`);
  const r = res.rows[0]!;
  return { coupleUsers: r.couple_users, weddings: r.weddings, vendorUsers: r.vendor_users, vendors: r.vendors };
}
