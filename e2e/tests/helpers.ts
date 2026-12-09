import { execSync } from 'node:child_process';

import { expect, request, type APIRequestContext, type APIResponse, type Browser, type Page } from '@playwright/test';

export const BASE = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:8310';
export const PASSWORD = 'E2e-password-123';

export const uid = () => Math.random().toString(36).slice(2, 8);

/** ISO date (yyyy-mm-dd) `days` from today. */
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export async function ok<T = any>(res: APIResponse): Promise<T> {
  if (!res.ok()) throw new Error(`${res.request().method()} ${res.url()} → ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Runs SQL on the E2E database (Docker container soon-e2e-db). Returns the raw rows text. */
export function sql(query: string): string {
  return execSync('docker exec -i soon-e2e-db psql -U soon -d soon -tA -v ON_ERROR_STOP=1', { input: query }).toString().trim();
}

export type Actor = { email: string; name: string; api: APIRequestContext };
export type VendorActor = Actor & { vendor: { id: string; slug: string; businessName: string } };
export type CoupleActor = Actor & { wedding: { id: string; partner1Name: string; partner2Name: string } };

/** A new account through Better Auth email sign-up, with its role set. API only (fast setup). */
export async function signUp(role: 'couple' | 'vendor', name: string): Promise<Actor> {
  const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: BASE } });
  const email = `e2e-${role}-${uid()}@example.com`;
  await ok(await api.post('/api/auth/sign-up/email', { data: { name, email, password: PASSWORD } }));
  await ok(await api.post('/api/me/role', { data: { role } }));
  return { email, name, api };
}

export async function makeVendor(opts: {
  businessName: string;
  plan?: 'basic' | 'pro' | 'premium';
  category?: string;
  regions?: string[];
}): Promise<VendorActor> {
  const a = await signUp('vendor', 'דנה כהן');
  const vendor = await ok(
    await a.api.post('/api/vendors', {
      data: {
        businessName: opts.businessName,
        firstName: 'דנה',
        category: opts.category ?? 'photography',
        phone: '0501234567',
        regions: opts.regions ?? ['center'],
        plan: opts.plan ?? 'basic',
        about: 'צלמת חתונות עם עשר שנות ניסיון. סטילס, מגנטים ואלבומים.',
        priceFrom: 600_000,
        priceTo: 1_200_000,
      },
    }),
  );
  return { ...a, vendor };
}

export async function makeCouple(p1 = 'נועה', p2 = 'איתי'): Promise<CoupleActor> {
  const a = await signUp('couple', p1);
  const res = await ok(
    await a.api.post('/api/weddings', {
      data: { partner1Name: p1, partner2Name: p2, phone: '0527654321', weddingDate: inDays(200), region: 'center', venueName: 'גני הדר' },
    }),
  );
  const wedding = res.wedding ?? res;
  return { ...a, wedding };
}

/** A browser page signed in as the actor (cookies copied from its API context). */
export async function pageAs(browser: Browser, actor: Actor): Promise<Page> {
  const ctx = await browser.newContext({
    baseURL: BASE,
    storageState: await actor.api.storageState(),
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    viewport: { width: 430, height: 932 },
  });
  await noTours(ctx);
  return ctx.newPage();
}

/** Draws a signature-like stroke in the pad with the mouse. */
export async function drawSignature(page: Page, testId = 'signature-pad') {
  const pad = page.getByTestId(testId);
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  const x0 = b.x + 30;
  const y0 = b.y + b.height * 0.6;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= 24; i++) {
    await page.mouse.move(x0 + (i * (b.width - 60)) / 24, y0 - Math.sin(i / 2.5) * b.height * 0.25, { steps: 2 });
  }
  await page.mouse.up();
}

/** A couple sends a message inquiry to a vendor (API). Returns the conversation id. */
export async function inquire(couple: CoupleActor, vendorId: string, message = 'היי! מתעניינים בצילום לחתונה שלנו. אפשר פרטים?') {
  const r = await ok(await couple.api.post(`/api/vendors/${vendorId}/inquiries`, { data: { kind: 'message', message, guestCount: 250 } }));
  return (r.conversationId ?? r.id) as string;
}

export async function expectVisibleText(page: Page, text: string | RegExp) {
  await expect(page.getByText(text).first()).toBeVisible();
}

/** Opens a route and waits until the static page is hydrated (handlers attached). */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

/** Turn off the first-visit guided tours (they cover the screen and block clicks). */
export async function noTours(target: { addInitScript: Page['addInitScript'] }) {
  await target.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return key.startsWith('soon.guides.') ? JSON.stringify({ off: true, seen: [] }) : get.call(this, key);
    };
  });
}
