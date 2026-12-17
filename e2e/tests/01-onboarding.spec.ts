import { expect, test, type Page } from '@playwright/test';

import { noTours, open, PASSWORD, uid } from './helpers';

/** Switch the sign-in screen to sign-up. Retries the click: right after load the button may not answer yet. */
async function toSignUp(page: Page) {
  await expect(async () => {
    const name = page.getByLabel('שם מלא');
    if (!(await name.isVisible())) await page.getByRole('button', { name: 'אין לכם חשבון? הרשמה' }).click({ timeout: 2_000 });
    await expect(name).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

/** Sign-up through the real screens: email sign-up, then the onboarding wizard of each side. */
test.describe('sign-up and onboarding (UI)', () => {
  test.beforeEach(({ page }) => noTours(page));
  test('a couple signs up with email and creates their wedding', async ({ page }) => {
    await open(page, '/sign-in?role=couple');
    await toSignUp(page);
    await page.getByLabel('שם מלא').fill('שירה לוי');
    await page.getByLabel('אימייל').fill(`e2e-ui-couple-${uid()}@example.com`);
    await page.getByLabel(/^סיסמה/).fill(PASSWORD);
    await page.getByRole('button', { name: 'יצירת חשבון' }).click();

    await expect(page).toHaveURL(/\/couple\/onboarding/);
    await page.getByLabel('שם בן/בת הזוג הראשון/ה').fill('שירה');
    await page.getByLabel('שם בן/בת הזוג השני/ה').fill('עומר');
    await page.getByRole('button', { name: 'המשך' }).click();
    await page.getByRole('button', { name: 'המשך' }).click();
    await page.getByRole('button', { name: 'בואו נתחיל' }).click();

    await expect(page).toHaveURL(/\/couple(\/|\?|$)(?!onboarding)/);
    await expect(page.getByText(/שירה/).first()).toBeVisible();
  });

  test('a vendor signs up, builds a profile and picks a plan', async ({ page }) => {
    const business = `סטודיו אור ${uid()}`;
    await open(page, '/sign-in?role=vendor');
    await toSignUp(page);
    await page.getByLabel('שם מלא').fill('מאיה בר');
    await page.getByLabel('אימייל').fill(`e2e-ui-vendor-${uid()}@example.com`);
    await page.getByLabel(/^סיסמה/).fill(PASSWORD);
    await page.getByRole('button', { name: 'יצירת חשבון' }).click();

    await expect(page).toHaveURL(/\/vendor\/onboarding/);
    await page.getByLabel('שם פרטי').fill('מאיה');
    await page.getByLabel('שם העסק').fill(business);
    await page.getByText('צילום סטילס', { exact: true }).click();
    await page.getByRole('button', { name: 'המשך' }).click();

    await page.getByText('מרכז', { exact: true }).click();
    await page.getByLabel('טלפון העסק').fill('0541112233');
    await page.getByRole('button', { name: 'המשך' }).click();

    // Step 3 (prices and about) can be skipped.
    await page.getByRole('button', { name: 'המשך' }).click();

    await page.getByRole('radio', { name: /Premium/i }).click();
    await page.getByRole('button', { name: 'יצירת הפרופיל' }).click();

    // Step 5 (cover, logo, photos) is optional.
    await expect(page.getByText('שלב 5 מתוך 5')).toBeVisible();
    await page.getByRole('button', { name: 'דלג, אעשה אחר כך' }).click();

    await expect(page).toHaveURL(/\/vendor(\/|\?|$)(?!onboarding)/);
    await expect(page.getByText(business).first()).toBeVisible();
  });
});
