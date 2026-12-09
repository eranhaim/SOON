import { expect, test } from '@playwright/test';

import { makeCouple, makeVendor, ok, open, pageAs, sql, uid } from './helpers';

/**
 * Paid plans rank higher (spec §17): active Premium, then active Pro, then Basic.
 * A plan that lapsed ranks like Basic. A Basic vendor that pays moves up.
 */
test.describe('search ranking by plan', () => {
  test('premium > pro > basic, lapsed plans drop, paying moves a vendor up', async ({ browser }) => {
    const tag = `ט${uid()}`;
    // Created oldest-first, so without plans the newest (basic) would come first.
    const premium = await makeVendor({ businessName: `${tag} פרימיום`, plan: 'premium' });
    const pro = await makeVendor({ businessName: `${tag} פרו`, plan: 'pro' });
    const basic = await makeVendor({ businessName: `${tag} בייסיק`, plan: 'basic' });
    const basic2 = await makeVendor({ businessName: `${tag} חינמי`, plan: 'basic' });
    const couple = await makeCouple();

    const search = async () =>
      (await ok(await couple.api.get(`/api/search/vendors?category=photography&q=${encodeURIComponent(tag)}`))).items.map(
        (v: { businessName: string }) => v.businessName,
      );

    expect(await search()).toEqual([`${tag} פרימיום`, `${tag} פרו`, `${tag} חינמי`, `${tag} בייסיק`]);

    // The couple sees the same order on the search screen.
    const page = await pageAs(browser, couple);
    await open(page, `/couple/explore?category=photography&q=${encodeURIComponent(tag)}`);
    const names = page.getByText(new RegExp(`^${tag} `));
    await expect(names.first()).toBeVisible();
    const shown = await names.allInnerTexts();
    const order = [...new Set(shown.map((s) => s.trim()))];
    expect(order.indexOf(`${tag} פרימיום`)).toBeLessThan(order.indexOf(`${tag} פרו`));
    expect(order.indexOf(`${tag} פרו`)).toBeLessThan(order.indexOf(`${tag} בייסיק`));

    // A premium plan whose period ended ranks like Basic (behind the active Pro).
    sql(`update vendor set plan_active_until = now() - interval '1 day' where id = '${premium.vendor.id}'`);
    const afterLapse = await search();
    expect(afterLapse[0]).toBe(`${tag} פרו`);
    sql(`update vendor set plan_active_until = now() + interval '30 days' where id = '${premium.vendor.id}'`);

    // The older Basic vendor pays for Pro on the (test-mode) payment page and moves above the other Basic one.
    const pay = await ok(await basic.api.post('/api/vendors/me/billing/pay', { data: { plan: 'pro' } }));
    const url = new URL(pay.url, 'http://x');
    const ref = url.searchParams.get('ref');
    const sig = url.searchParams.get('sig');
    expect(ref && sig, `test payment url has ref+sig: ${pay.url}`).toBeTruthy();
    const amount = Number(url.searchParams.get('amount') ?? 0);
    await ok(await basic.api.post('/api/payments/test/complete', { data: { ref, sig, ok: true, amount } }));

    const billing = await ok(await basic.api.get('/api/vendors/me/billing'));
    expect(JSON.stringify(billing)).toContain('pro');
    // Premium first; then the two active Pro vendors (the newer one first); the free one last.
    expect(await search()).toEqual([`${tag} פרימיום`, `${tag} בייסיק`, `${tag} פרו`, `${tag} חינמי`]);
    expect(basic2.vendor.id).toBeTruthy();
  });
});
