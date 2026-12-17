import { expect, request, test } from '@playwright/test';

import { BASE, PASSWORD, inquire, makeCouple, makeVendor, ok, open, pageAs, sql, uid } from './helpers';

/** The account can sign in with email and password (a new, cookie-less context). */
async function canSignIn(email: string) {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE } });
  const res = await api.post('/api/auth/sign-in/email', { data: { email, password: PASSWORD } });
  await api.dispose();
  return res.ok();
}

/**
 * Account deletion (App Store 5.1.1(v), Google Play): a user deletes their own account from the app.
 * The typed word and the password are checked; the other side of a chat keeps working.
 */
test('a vendor and a couple delete their own accounts', async ({ browser }) => {
  const tag = `מ${uid()}`;
  const vendor = await makeVendor({ businessName: `${tag} פרחים`, category: 'flowers' });
  const couple = await makeCouple('שירה', 'עומר');
  await inquire(couple, vendor.vendor.id);

  // 1. Wrong confirmation word, missing password, wrong password: nothing is deleted.
  expect((await vendor.api.post('/api/me/delete-account', { data: { confirm: 'מחק' } })).status()).toBe(400);
  const noPassword = await vendor.api.post('/api/me/delete-account', { data: { confirm: 'מחיקה' } });
  expect(noPassword.status()).toBe(400);
  expect((await noPassword.json()).field).toBe('password');
  const wrong = await vendor.api.post('/api/me/delete-account', { data: { confirm: 'מחיקה', password: 'not-my-password-1' } });
  expect(wrong.status()).toBe(400);
  expect((await wrong.json()).field).toBe('password');
  expect(await canSignIn(vendor.email)).toBe(true);

  // 2. The vendor deletes the account from the settings screen.
  const vp = await pageAs(browser, vendor);
  await open(vp, '/vendor/settings');
  await vp.getByRole('button', { name: 'מחיקת החשבון' }).click();
  await vp.getByLabel(/כדי לאשר, כתבו/).fill('מחיקה');
  await vp.getByLabel('הסיסמה שלכם').fill(PASSWORD);
  await vp.getByRole('button', { name: 'למחוק את החשבון לצמיתות' }).click();
  await expect(vp).toHaveURL(/choose-role|sign-in|\/$/);
  expect(await canSignIn(vendor.email)).toBe(false);
  expect(sql(`select count(*) from vendor where id = '${vendor.vendor.id}'`)).toBe('0');

  // 3. The couple still sees their conversations (the vendor's lead is gone, nothing breaks).
  await ok(await couple.api.get('/api/conversations'));

  // 4. The couple deletes the account (API); the wedding they alone owned is gone.
  await ok(await couple.api.post('/api/me/delete-account', { data: { confirm: 'מחיקה', password: PASSWORD } }));
  expect(await canSignIn(couple.email)).toBe(false);
  expect(sql(`select count(*) from wedding where id = '${couple.wedding.id}'`)).toBe('0');
  expect((await couple.api.get('/api/me/guides')).status()).toBe(401);
});
