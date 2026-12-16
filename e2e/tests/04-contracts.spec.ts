import { expect, test } from '@playwright/test';

import { drawSignature, inquire, makeCouple, makeVendor, ok, open, pageAs, uid } from './helpers';

const TEMPLATE = `# הסכם צילום חתונה

## הצדדים
הסכם בין {{שם העסק}} ({{שם נותן השירות}}, טלפון {{טלפון העסק}}) לבין {{שם הלקוח}}.

## האירוע
תאריך האירוע: {{תאריך האירוע}}. המחיר הכולל: 8,500 ₪. מקדמה: 2,000 ₪ בחתימה.

## פרטי הלקוח
ת.ז.: {{ת.ז. הלקוח}}. כתובת: {{כתובת הלקוח}}.

## ביטול
ביטול עד 60 יום לפני האירוע: המקדמה מוחזרת במלואה.`;

/**
 * The full contract flow: a template filled from the client card, a text edit, the vendor's
 * drawn signature, the card in the chat, and the couple signing on the public link.
 */
test('vendor sends a contract in the chat and the couple signs it with a drawn signature', async ({ browser }) => {
  const vendor = await makeVendor({ businessName: `צילום אור ${uid()}`, plan: 'pro' });
  const couple = await makeCouple('רוני', 'אלון');
  const conversationId = await inquire(couple, vendor.vendor.id);
  const [leadRow] = (await ok(await vendor.api.get('/api/leads'))).items;
  const leadId: string = leadRow.id;

  // A saved empty format (template) in the vendor's library.
  const tpl = await ok(await vendor.api.post('/api/vendors/me/contract-templates', { data: { name: 'חוזה צילום E2E', body: TEMPLATE } }));
  expect(tpl.id).toBeTruthy();

  const vp = await pageAs(browser, vendor);

  // 1. From the client card: new contract → my template → draft filled from the system data.
  await open(vp, `/vendor/lead/${leadId}`);
  await vp.getByTestId('lead-new-contract').click();
  await vp.getByText('חוזה צילום E2E').click();
  await vp.getByTestId('create-contract').click();
  await expect(vp).toHaveURL(/\/vendor\/contracts\/[0-9a-f-]{36}/);
  const contractId = vp.url().split('/').pop()!.split('?')[0]!;
  // The screen opens straight in the editor: values from the card, no raw marks.
  const doc = vp.getByTestId('contract-document');
  await expect(doc).toContainText('רוני');
  await expect(doc).toContainText(vendor.vendor.businessName);
  await expect(doc).not.toContainText('{{');
  await expect(doc).not.toContainText('#');
  await expect(vp.getByTestId('missing-count')).toContainText('הכל מולא');

  // 2. The vendor changes the price in the paragraph editor; the draft saves itself.
  await doc.getByText(/8,500 ₪/).click();
  const input = vp.getByTestId('block-input');
  const text = await input.inputValue();
  expect(text).toContain('8,500 ₪');
  await input.fill(text.replace('8,500 ₪', '9,200 ₪'));
  await vp.getByTestId('block-done').click();
  await expect(doc).toContainText('9,200 ₪');
  await expect
    .poll(async () => (await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`))).body, { timeout: 20_000 })
    .toContain('9,200 ₪');

  // 3. Sign and send: the vendor draws a signature in the box. Nothing is missing, so no warning.
  await vp.getByTestId('open-send').click();
  await drawSignature(vp);
  await vp.getByTestId('send-contract').click();
  await expect.poll(async () => (await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`))).status).toBe('sent');
  const sent = await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`));
  expect(sent.token).toBeTruthy();
  // A sent contract is locked for edits.
  expect((await vendor.api.put(`/api/vendors/me/contracts/${contractId}`, { data: { body: 'x' } })).ok()).toBe(false);
  // Sending moved the client to "booked".
  const leadAfter = (await ok(await vendor.api.get('/api/leads'))).items.find((l: { id: string }) => l.id === leadId);
  expect(leadAfter.status).toBe('booked');

  // 4. The couple finds the contract card in the chat and opens the signing page.
  const cp = await pageAs(browser, couple);
  await open(cp, `/messages/${conversationId}`);
  const card = cp.getByTestId('chat-contract-card');
  await expect(card).toBeVisible();
  await card.click();
  await expect(cp).toHaveURL(new RegExp(`/sign/${sent.token}`));
  await expect(cp.getByTestId('contract-document')).toContainText('9,200 ₪');

  // The sign button stays off until every part is done.
  const submit = cp.getByTestId('sign-submit');
  await expect(submit).toBeDisabled();
  await cp.getByTestId('signer-field-id').fill('123456789'); // bad check digit
  await cp.getByTestId('signer-field-address').fill('הרצל 10, תל אביב');
  await drawSignature(cp);
  await cp.getByTestId('agree').click();
  // A wrong ID number (bad check digit) keeps the button off.
  await expect(submit).toBeDisabled();

  await cp.getByTestId('signer-field-id').fill('000000018');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(cp.getByTestId('signed-banner')).toBeVisible();

  // 5. The vendor sees it signed, with the audit trail in the printable copy.
  const signed = await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`));
  expect(signed.status).toBe('signed');
  await open(vp, `/vendor/contracts/${contractId}`);
  await expect(vp.getByTestId('signed-card')).toBeVisible();
  const print = await vendor.api.get(`/api/vendors/me/contracts/${contractId}/print`);
  const html = await print.text();
  expect(html).toContain('000000018');
  expect(html).toContain('הרצל 10');
  expect(html).toContain('<svg');
  expect(html).toContain('9,200');
  // The public copy (anyone with the link) masks the ID number and hides the IP (SOON-012).
  const pub = await (await couple.api.get(`/api/contracts/${sent.token}/print`)).text();
  expect(pub).toContain('9,200');
  expect(pub).toContain('*****018');
  expect(pub).not.toContain('000000018');
  expect(pub).not.toContain('IP <span');
  expect(html).toContain('IP <span');

  // A second signature is refused; the library filter finds the signed contract.
  const again = await couple.api.post(`/api/contracts/${sent.token}/sign`, {
    data: { name: 'רוני', fields: {}, signature: { width: 300, height: 180, paths: ['M1 1 L2 2'] }, agree: true },
  });
  expect(again.ok()).toBe(false);
  const lib = await ok(await vendor.api.get('/api/vendors/me/contracts?status=signed'));
  expect(lib.items.map((c: { id: string }) => c.id)).toContain(contractId);

  // 6. The couple's own list shows the signed contract.
  await open(cp, '/couple/planning/contracts');
  await expect(cp.getByText(/נחתם/).first()).toBeVisible();
});

/**
 * A saved template → a contract with no client in the CRM. Missing details warn, they do not
 * block: the vendor sends anyway, the blanks print as lines, and a booked client card opens.
 */
test('a contract from my template with missing details is sent after a warning', async ({ browser }) => {
  const vendor = await makeVendor({ businessName: `אולם ${uid()}`, plan: 'pro' });
  const tpl = await ok(await vendor.api.post('/api/vendors/me/contract-templates', { data: { name: 'תבנית חסרה E2E', body: TEMPLATE } }));
  const vp = await pageAs(browser, vendor);

  await open(vp, `/vendor/contracts/template/${tpl.id}`);
  await expect(vp.getByTestId('template-document')).toContainText('ביטול עד 60 יום');
  await expect(vp.getByTestId('template-document')).not.toContainText('{{');
  await vp.getByRole('button', { name: 'חוזה ללקוח מהתבנית' }).click();
  // No clients yet: the name is optional and the contract opens at once.
  await vp.getByTestId('create-contract').click();
  await expect(vp).toHaveURL(/\/vendor\/contracts\/[0-9a-f-]{36}/);
  const contractId = vp.url().split('/').pop()!.split('?')[0]!;

  const doc = vp.getByTestId('contract-document');
  await expect(doc).toContainText(vendor.vendor.businessName);
  await expect(doc).not.toContainText('{{');
  await expect(vp.getByTestId('missing-count')).toContainText('חסר');
  // A value typed in the fields bar shows in the text at once.
  await vp.getByTestId('field-שם הלקוח').fill('דור ושני');
  await expect(doc).toContainText('דור ושני');

  // The event date is still empty: a warning with "send anyway", then the normal send sheet.
  await vp.getByTestId('open-send').click();
  await expect(vp.getByText('שים לב, חסר מידע')).toBeVisible();
  await expect(vp.getByText(/תאריך האירוע/).last()).toBeVisible();
  await vp.getByRole('button', { name: 'לשלוח בכל זאת' }).click();
  await drawSignature(vp);
  await vp.getByTestId('send-contract').click();
  await expect.poll(async () => (await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`))).status).toBe('sent');

  const sent = await ok(await vendor.api.get(`/api/vendors/me/contracts/${contractId}`));
  const pub = await (await vendor.api.get(`/api/contracts/${sent.token}/print`)).text();
  expect(pub).toContain('דור ושני');
  // The empty event date prints as a line to fill by hand.
  expect(pub).toMatch(/תאריך האירוע: <span class="fill"><\/span>/);
  expect(pub).not.toContain('{{');
  // Sending opened a booked client card for the typed name.
  const leads = (await ok(await vendor.api.get('/api/leads'))).items as { clientName: string; status: string }[];
  expect(leads.find((l) => l.clientName === 'דור ושני')?.status).toBe('booked');
});

test('contract library: templates, duplicate, unsend and cancel', async () => {
  const vendor = await makeVendor({ businessName: `הפקות ${uid()}`, plan: 'basic' });
  const list = await ok(await vendor.api.get('/api/vendors/me/contract-templates'));
  expect(list.starters.length).toBeGreaterThan(0);

  // A contract for a client who is not in the CRM, from a SOON starter template.
  const c = await ok(await vendor.api.post('/api/vendors/me/contracts', { data: { starter: 0, clientName: 'דור ושני' } }));
  expect(c.status).toBe('draft');
  // Starter formats have blanks the vendor must fill before sending.
  const blocked = await vendor.api.post(`/api/vendors/me/contracts/${c.id}/send`, {
    data: { vendorSignature: { width: 300, height: 180, paths: ['M10 10 L200 90'] } },
  });
  expect(blocked.status()).toBe(400);

  const dup = await ok(await vendor.api.post(`/api/vendors/me/contracts/${c.id}/duplicate`));
  expect(dup.id).not.toBe(c.id);

  // Fill the blanks, send, take it back to draft, send again, then cancel.
  const body = (c.body as string).replace(/\{\{([^}]+)\}\}/g, (m, label: string) => (label === 'ת.ז. הלקוח' || label === 'כתובת הלקוח' ? m : 'X'));
  await ok(await vendor.api.put(`/api/vendors/me/contracts/${c.id}`, { data: { body } }));
  const sig = { vendorSignature: { width: 300, height: 180, paths: ['M10 10 L200 90'] }, saveSignature: true };
  const s1 = await ok(await vendor.api.post(`/api/vendors/me/contracts/${c.id}/send`, { data: sig }));
  expect(s1.contract.status).toBe('sent');
  expect(s1.postedToChat).toBe(false);
  // The signature was saved for next time.
  expect((await ok(await vendor.api.get('/api/vendors/me/signature'))).signature).toBeTruthy();
  const back = await ok(await vendor.api.post(`/api/vendors/me/contracts/${c.id}/unsend`));
  expect(back.status).toBe('draft');
  expect((await vendor.api.get(`/api/contracts/${s1.contract.token}`)).status()).toBe(404);
  await ok(await vendor.api.post(`/api/vendors/me/contracts/${c.id}/send`, { data: {} }));
  const cancelled = await ok(await vendor.api.post(`/api/vendors/me/contracts/${c.id}/cancel`));
  expect(cancelled.status).toBe('cancelled');

  const search = await ok(await vendor.api.get('/api/vendors/me/contracts?q=' + encodeURIComponent('דור')));
  expect(search.items.length).toBe(2);
});

test('AI edits the contract from a plain request', async ({ browser }) => {
  const vendor = await makeVendor({ businessName: `סטודיו ${uid()}`, plan: 'premium' });
  const c = await ok(await vendor.api.post('/api/vendors/me/contracts', { data: { clientName: 'גל ומור' } }));
  await ok(await vendor.api.put(`/api/vendors/me/contracts/${c.id}`, { data: { body: TEMPLATE } }));
  const tpl = await ok(await vendor.api.get('/api/vendors/me/contract-templates'));

  if (!tpl.aiAvailable) {
    // Without a key the server says so clearly (no crash, no silent failure).
    const r = await vendor.api.post('/api/vendors/me/contracts/ai/edit', { data: { body: TEMPLATE, instruction: 'שנה את המקדמה ל-3,000 ₪' } });
    expect(r.status()).toBe(503);
    test.info().annotations.push({ type: 'note', description: 'AI key not set: ran the 503 check only (set E2E_AI=1).' });
    return;
  }

  const vp = await pageAs(browser, vendor);
  await open(vp, `/vendor/contracts/${c.id}`);
  await vp.getByTestId('ai-edit').click();
  await vp.getByTestId('ai-instruction').fill('שנה את המקדמה ל-3,000 ₪ ואת המחיר הכולל ל-9,900 ₪');
  await vp.getByRole('button', { name: 'הצגת השינויים' }).click();
  await expect(vp.getByTestId('ai-proposal')).toBeVisible({ timeout: 90_000 });
  await vp.getByRole('button', { name: 'אישור השינויים' }).click();
  await vp.getByTestId('save-contract').click();
  await expect
    .poll(async () => (await ok(await vendor.api.get(`/api/vendors/me/contracts/${c.id}`))).body as string, { timeout: 20_000 })
    .toMatch(/3,000[\s\S]*|9,900/);
  const body = (await ok(await vendor.api.get(`/api/vendors/me/contracts/${c.id}`))).body as string;
  expect(body).toContain('3,000');
  expect(body).toContain('9,900');
  expect(body).not.toContain('8,500');
});
