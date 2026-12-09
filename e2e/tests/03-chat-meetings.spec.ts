import { expect, test } from '@playwright/test';

import { inDays, makeCouple, makeVendor, ok, open, pageAs, uid } from './helpers';

/** Couple ↔ vendor: inquiry from the vendor page, chat both ways, match call, vendor meeting. */
test('couple and vendor talk, book a match call and a meeting', async ({ browser }) => {
  const vendor = await makeVendor({ businessName: `צילומי ים ${uid()}`, plan: 'premium' });
  const couple = await makeCouple('מיכל', 'יונתן');
  const cp = await pageAs(browser, couple);
  const vp = await pageAs(browser, vendor);

  // 1. The couple writes to the vendor from the vendor page.
  await open(cp, `/couple/vendors/${vendor.vendor.id}`);
  await expect(cp.getByText(vendor.vendor.businessName).first()).toBeVisible();
  await cp.getByRole('button', { name: 'הודעה', exact: true }).click();
  await cp.getByLabel('ההודעה').fill('שלום! אנחנו מתחתנים בקיץ ומחפשים צלמת. מה המחירים?');
  await cp.getByRole('button', { name: /שליחה$/ }).click();

  // The vendor gets a thread (and a lead in the CRM).
  await expect.poll(async () => (await ok(await vendor.api.get('/api/conversations'))).length).toBe(1);
  const threads = await ok(await vendor.api.get('/api/conversations'));
  const conversationId: string = threads[0].id;
  const leads = await ok(await vendor.api.get('/api/leads'));
  expect(JSON.stringify(leads)).toContain('מיכל');

  // 2. The vendor reads and answers in the chat screen.
  await open(vp, `/messages/${conversationId}`);
  await expect(vp.getByText('מה המחירים?', { exact: false })).toBeVisible();
  await vp.getByLabel('הודעה', { exact: true }).fill('מזל טוב! החבילה מתחילה ב־6,000 ₪. נשמח לדבר.');
  await vp.getByLabel('שליחה', { exact: true }).click();
  await expect(vp.getByText('מזל טוב! החבילה מתחילה')).toBeVisible();

  // 3. The couple sees the answer.
  await open(cp, `/messages/${conversationId}`);
  await expect(cp.getByText('מזל טוב! החבילה מתחילה')).toBeVisible();

  // 4. The couple books a match call in one of the vendor's free slots.
  await open(cp, `/couple/vendors/${vendor.vendor.id}`);
  await cp.getByRole('button', { name: 'קביעת שיחת התאמה' }).click();
  const slot = cp.getByText(/^\d{2}:\d{2}$/).first();
  await expect(slot).toBeVisible();
  await slot.click();
  await cp.getByRole('button', { name: /^קביעת שיחה ב/ }).click();

  await expect
    .poll(async () => (await ok(await vendor.api.get(`/api/calendar?from=${inDays(-1)}&to=${inDays(30)}`))).map((e: { kind: string }) => e.kind))
    .toContain('call');
  await open(vp, `/messages/${conversationId}`);
  await expect(vp.getByText(/קבענו שיחת התאמה/)).toBeVisible();

  // 5. The vendor sets an in-person meeting for this couple; it shows in the couple's calendar.
  const start = new Date(`${inDays(5)}T15:00:00+02:00`);
  await ok(
    await vendor.api.post('/api/calendar', {
      data: {
        status: 'booked',
        kind: 'meeting',
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3_600_000).toISOString(),
        title: 'פגישת היכרות בסטודיו',
        weddingId: couple.wedding.id,
      },
    }),
  );
  const events = await ok(await couple.api.get('/api/planning/events'));
  expect(JSON.stringify(events)).toContain('פגישת היכרות בסטודיו');
  await open(cp, '/couple/planning/calendar');
  await expect(cp.getByText('פגישת היכרות בסטודיו').first()).toBeVisible();

  // The vendor's calendar screen lists the meeting too.
  await open(vp, '/vendor/calendar');
  if (inDays(5).slice(0, 7) !== inDays(0).slice(0, 7)) await vp.getByLabel('החודש הבא').click();
  await vp.getByLabel(inDays(5), { exact: true }).click();
  await expect(vp.getByText('פגישת היכרות בסטודיו').first()).toBeVisible();
});
