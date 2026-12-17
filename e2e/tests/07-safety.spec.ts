import { expect, test } from '@playwright/test';

import { inquire, makeCouple, makeVendor, ok, open, pageAs, sql, uid } from './helpers';

/**
 * User safety (App Store guideline 1.2): block a chat, report content, filter offensive words.
 * The couple blocks the vendor from the chat screen, reports the chat, then unblocks.
 */
test('a couple blocks and reports a chat; offensive words are refused', async ({ browser }) => {
  const tag = `ב${uid()}`;
  const vendor = await makeVendor({ businessName: `${tag} תקליטן`, category: 'dj' });
  const couple = await makeCouple('יעל', 'דן');
  const chatId = await inquire(couple, vendor.vendor.id);

  // 1. Block from the chat menu.
  const cp = await pageAs(browser, couple);
  await open(cp, `/messages/${chatId}`);
  await cp.getByRole('button', { name: 'אפשרויות השיחה' }).click();
  // The menu button's name starts with the icon glyph; the regex skips it but not "ביטול החסימה".
  const blockButton = cp.getByRole('button', { name: /(^|\s)חסימה$/ });
  await blockButton.click(); // the menu
  await blockButton.click(); // the confirm dialog
  await expect(cp.getByText('חסמתם את השיחה. הצד השני לא יכול לכתוב לכם.')).toBeVisible();

  // 2. The vendor cannot write, cannot unblock, and sees the chat as closed. The couple cannot inquire again.
  expect((await vendor.api.post(`/api/conversations/${chatId}/messages`, { data: { body: 'שלום?' } })).status()).toBe(403);
  expect((await ok(await vendor.api.get(`/api/conversations/${chatId}`))).blocked).toBe('other');
  expect((await vendor.api.put(`/api/conversations/${chatId}/block`, { data: { blocked: false } })).status()).toBe(403);
  const again = await couple.api.post(`/api/vendors/${vendor.vendor.id}/inquiries`, { data: { kind: 'message', message: 'שוב שלום, אפשר פרטים?', guestCount: 250 } });
  expect(again.status()).toBe(403);

  // 3. Report the chat: the report is saved with a copy of the messages.
  await cp.getByRole('button', { name: 'אפשרויות השיחה' }).click();
  await cp.getByRole('button', { name: 'דיווח על השיחה' }).click();
  await cp.getByRole('button', { name: 'הטרדה או שפה פוגענית' }).click();
  await cp.getByRole('button', { name: 'שליחת הדיווח' }).click();
  await expect(cp.getByText('הדיווח נשלח')).toBeVisible();
  expect(sql(`select count(*) from content_report where kind = 'vendor_chat' and target_id = '${chatId}' and reason = 'abuse'`)).toBe('1');
  expect(sql(`select count(*) from content_report where target_id = '${chatId}' and snapshot like '%מתעניינים%'`)).toBe('1');

  // 4. Unblock: the message box is back and the vendor can answer.
  await cp.getByRole('button', { name: 'ביטול החסימה' }).click();
  await expect(cp.getByLabel('הודעה', { exact: true })).toBeVisible();
  await ok(await vendor.api.post(`/api/conversations/${chatId}/messages`, { data: { body: 'שלום! בשמחה.' } }));

  // 5. Offensive words are refused in reviews; a clean review can be reported once (duplicates are merged).
  const bad = await couple.api.put(`/api/vendors/${vendor.vendor.id}/my-review`, { data: { rating: 1, body: 'איזה מניאק, לא ממליצים בכלל' } });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).field).toBe('body');
  await ok(await couple.api.put(`/api/vendors/${vendor.vendor.id}/my-review`, { data: { rating: 4, body: 'שירות טוב ומקצועי, ממליצים.' } }));
  const reviewId = sql(`select id from review where vendor_id = '${vendor.vendor.id}'`);
  for (let i = 0; i < 2; i++) {
    expect((await vendor.api.post('/api/reports', { data: { kind: 'review', targetId: reviewId, reason: 'fake' } })).status()).toBe(201);
  }
  expect(sql(`select count(*) from content_report where kind = 'review' and target_id = '${reviewId}'`)).toBe('1');
});
