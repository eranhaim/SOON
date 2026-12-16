import { expect, test } from '@playwright/test';

import { inquire, makeCouple, makeVendor, ok, open, pageAs, uid } from './helpers';

/**
 * Reviews (SOON-005) only once the vendor answered (or REVIEW_NO_REPLY_DAYS without an answer);
 * they show on the vendor page and in search with a context tag; vendors reply.
 */
test('a couple reviews a vendor after contacting them', async ({ browser }) => {
  const tag = `ב${uid()}`;
  const vendor = await makeVendor({ businessName: `${tag} מוזיקה`, category: 'dj', plan: 'basic' });
  const other = await makeVendor({ businessName: `${tag} צלילים`, category: 'dj', plan: 'basic' });
  const couple = await makeCouple('הדס', 'נדב');
  const cp = await pageAs(browser, couple);

  // 1. No contact yet: the couple cannot review (API and screen).
  const before = await ok(await couple.api.get(`/api/vendors/${vendor.vendor.id}/my-review`));
  expect(before.canReview).toBe(false);
  const denied = await couple.api.put(`/api/vendors/${vendor.vendor.id}/my-review`, { data: { rating: 5, body: 'ביקורת בלי קשר אמיתי לספק' } });
  expect(denied.status()).toBe(403);
  await open(cp, `/couple/vendors/${vendor.vendor.id}`);
  await cp.getByRole('button', { name: 'כתיבת ביקורת' }).click();
  await expect(cp.getByText(/אפשר לכתוב ביקורת על עסק שהייתם איתו בקשר/)).toBeVisible();

  // 2. Just wrote: not yet (the couple waits for an answer). Once the vendor answers, the form opens.
  const conversationId = await inquire(couple, vendor.vendor.id);
  const waiting = await ok(await couple.api.get(`/api/vendors/${vendor.vendor.id}/my-review`));
  expect(waiting.canReview).toBe(false);
  expect(waiting.reason).toBe('wait');
  await ok(await vendor.api.post(`/api/conversations/${conversationId}/messages`, { data: { body: 'היי! נשמח לשמוע עוד על החתונה' } }));
  const allowed = await ok(await couple.api.get(`/api/vendors/${vendor.vendor.id}/my-review`));
  expect(allowed.canReview).toBe(true);
  expect(allowed.context).toBe('contact');
  await open(cp, `/couple/vendors/${vendor.vendor.id}`);
  await cp.getByRole('button', { name: 'כתיבת ביקורת' }).click();
  await cp.getByLabel('5 כוכבים').first().click();
  const text = 'די ג׳יי מדהים! רחבה מלאה כל הלילה, מקצועי ונעים. ממליצים בחום.';
  await cp.getByLabel('איך היה לעבוד איתם?').fill(text);
  await cp.getByRole('button', { name: 'פרסום' }).click();

  await expect
    .poll(async () => JSON.stringify(await ok(await couple.api.get(`/api/vendors/${vendor.vendor.slug}/reviews`))))
    .toContain('רחבה מלאה');

  // 3. The vendor replies; the reply shows on the public page with the review.
  const reviews = await ok(await vendor.api.get(`/api/vendors/${vendor.vendor.slug}/reviews`));
  const items = reviews.items ?? reviews;
  const reviewId: string = items[0].id;
  await ok(await vendor.api.put(`/api/vendors/me/reviews/${reviewId}/reply`, { data: { reply: 'תודה רבה! היה כיף לחגוג איתכם.' } }));
  await open(cp, `/couple/vendors/${vendor.vendor.id}`);
  await expect(cp.getByText('רחבה מלאה', { exact: false }).first()).toBeVisible();
  await expect(cp.getByText('תודה רבה! היה כיף לחגוג איתכם.').first()).toBeVisible();

  // 4. Search: the rating shows on the card, and "top rated" puts the reviewed vendor first.
  const res = await ok(await couple.api.get(`/api/search/vendors?category=dj&q=${encodeURIComponent(tag)}&sort=rating`));
  expect(res.items[0].businessName).toBe(vendor.vendor.businessName);
  expect(res.items[0].ratingAvg).toBe(5);
  expect(res.items[0].reviewCount).toBe(1);
  expect(res.items[1].businessName).toBe(other.vendor.businessName);

  // 5. When the vendor marks the couple as booked, an updated review becomes "verified".
  const [lead] = (await ok(await vendor.api.get('/api/leads'))).items;
  await ok(await vendor.api.patch(`/api/leads/${lead.id}`, { data: { status: 'booked' } }));
  await ok(await couple.api.put(`/api/vendors/${vendor.vendor.id}/my-review`, { data: { rating: 5, body: `${text} (עודכן)` } }));
  const after = await ok(await couple.api.get(`/api/vendors/${vendor.vendor.slug}/reviews`));
  expect((after.items ?? after)[0].verified).toBe(true);
  expect((after.items ?? after)[0].context).toBe('worked');
});
