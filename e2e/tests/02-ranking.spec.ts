import { expect, test } from '@playwright/test';

import { makeCouple, makeVendor, ok, open, pageAs, sql, uid } from './helpers';

/**
 * Search order (spec §17, SOON-022): complete pages (3+ photos and an "about") come first.
 * Among them only an active Premium plan is lifted, and it is labeled "מקודם" (promoted).
 * Pro adds business tools, not a search boost. A lapsed Premium ranks like the rest.
 */
test.describe('search ranking by plan', () => {
  test('complete pages first, active Premium promoted and labeled, lapsed plans drop', async ({ browser }) => {
    const tag = `ט${uid()}`;
    const premium = await makeVendor({ businessName: `${tag} פרימיום`, plan: 'premium' });
    const pro = await makeVendor({ businessName: `${tag} פרו`, plan: 'pro' });
    const basic = await makeVendor({ businessName: `${tag} בייסיק`, plan: 'basic' });
    // The newest vendor, but without photos: its page is not complete.
    const bare = await makeVendor({ businessName: `${tag} חינמי`, plan: 'basic' });
    for (const v of [premium, pro, basic]) {
      sql(
        `insert into vendor_media (vendor_id, url, sort_order) select '${v.vendor.id}', 'https://example.com/p' || n || '.jpg', n from generate_series(1, 3) n`,
      );
    }
    const couple = await makeCouple();

    type Card = { businessName: string; promoted?: boolean };
    const search = async (): Promise<Card[]> =>
      (await ok(await couple.api.get(`/api/search/vendors?category=photography&q=${encodeURIComponent(tag)}`))).items;
    const names = (cards: Card[]) => cards.map((c) => c.businessName);

    // Premium first; then the other complete pages (newest first); the incomplete page last.
    const first = await search();
    expect(names(first)).toEqual([`${tag} פרימיום`, `${tag} בייסיק`, `${tag} פרו`, `${tag} חינמי`]);
    expect(first.filter((c) => c.promoted).map((c) => c.businessName)).toEqual([`${tag} פרימיום`]);

    // The couple sees the same order on the search screen.
    const page = await pageAs(browser, couple);
    await open(page, `/couple/explore?category=photography&q=${encodeURIComponent(tag)}`);
    const shownNames = page.getByText(new RegExp(`^${tag} `));
    await expect(shownNames.first()).toBeVisible();
    const order = [...new Set((await shownNames.allInnerTexts()).map((s) => s.trim()))];
    expect(order.indexOf(`${tag} פרימיום`)).toBeLessThan(order.indexOf(`${tag} פרו`));
    expect(order.indexOf(`${tag} פרו`)).toBeLessThan(order.indexOf(`${tag} חינמי`));
    await expect(page.getByText('מקודם').first()).toBeVisible();

    // A Premium plan whose period ended loses the lift and the label.
    sql(`update vendor set plan_active_until = now() - interval '1 day' where id = '${premium.vendor.id}'`);
    const afterLapse = await search();
    expect(names(afterLapse)).toEqual([`${tag} בייסיק`, `${tag} פרו`, `${tag} פרימיום`, `${tag} חינמי`]);
    expect(afterLapse.some((c) => c.promoted)).toBe(false);
    sql(`update vendor set plan_active_until = now() + interval '30 days' where id = '${premium.vendor.id}'`);

    // A Basic vendor pays for Pro on the (test-mode) payment page; the plan changes, the order does not.
    const pay = await ok(await basic.api.post('/api/vendors/me/billing/pay', { data: { plan: 'pro' } }));
    const url = new URL(pay.url, 'http://x');
    const ref = url.searchParams.get('ref');
    const sig = url.searchParams.get('sig');
    expect(ref && sig, `test payment url has ref+sig: ${pay.url}`).toBeTruthy();
    const amount = Number(url.searchParams.get('amount') ?? 0);
    await ok(await basic.api.post('/api/payments/test/complete', { data: { ref, sig, ok: true, amount } }));

    const billing = await ok(await basic.api.get('/api/vendors/me/billing'));
    expect(JSON.stringify(billing)).toContain('pro');
    expect(names(await search())).toEqual([`${tag} פרימיום`, `${tag} בייסיק`, `${tag} פרו`, `${tag} חינמי`]);
    expect(bare.vendor.id).toBeTruthy();
  });
});
