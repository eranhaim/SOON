/**
 * HTML → PDF with headless Chromium (playwright-core, no bundled browser).
 *
 * One browser is shared by all renders and closed after a few idle minutes. At most two pages
 * render at once, each with a time limit. Pages get no network: everything they need (fonts,
 * logo) is inlined as data: URIs, so user text in a document cannot make the server fetch.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import type { FastifyBaseLogger } from 'fastify';
import { chromium, type Browser } from 'playwright-core';

import { env } from '../env';

const MAX_CONCURRENT = 2;
const RENDER_TIMEOUT_MS = 25_000;
const IDLE_CLOSE_MS = 5 * 60_000;
const CACHE_MAX = 40;

/** No Chromium on this machine: the caller answers 503. */
export class PdfUnavailableError extends Error {
  constructor() {
    super('No Chromium/Chrome executable found for PDF rendering (set CHROMIUM_PATH)');
  }
}

function playwrightChromes(): string[] {
  const base = process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
    : process.env.HOME
      ? path.join(process.env.HOME, '.cache', 'ms-playwright')
      : null;
  if (!base || !existsSync(base)) return [];
  try {
    return readdirSync(base)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
      .flatMap((d) => [
        path.join(base, d, 'chrome-win64', 'chrome.exe'),
        path.join(base, d, 'chrome-win', 'chrome.exe'),
        path.join(base, d, 'chrome-linux64', 'chrome'),
        path.join(base, d, 'chrome-linux', 'chrome'),
      ]);
  } catch {
    return [];
  }
}

let executable: string | null | undefined;

/** CHROMIUM_PATH, else a local Chrome / Edge / Playwright Chromium, else the usual Linux paths. */
function findExecutable(): string | null {
  if (executable !== undefined) return executable;
  const candidates = [
    env.CHROMIUM_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ...playwrightChromes(),
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((p): p is string => Boolean(p));
  executable = candidates.find((p) => existsSync(p)) ?? null;
  return executable;
}

export const pdfAvailable = () => Boolean(findExecutable());

let browserPromise: Promise<Browser> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let active = 0;
const waiters: (() => void)[] = [];

function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    const exe = findExecutable();
    if (!exe) return Promise.reject(new PdfUnavailableError());
    browserPromise = chromium
      .launch({
        executablePath: exe,
        headless: true,
        timeout: 30_000,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-first-run', '--disable-extensions'],
      })
      .then((b) => {
        b.on('disconnected', () => {
          browserPromise = null;
        });
        return b;
      })
      .catch((err) => {
        browserPromise = null;
        throw err;
      });
  }
  return browserPromise;
}

function scheduleIdleClose() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (active > 0) return scheduleIdleClose();
    void closePdfBrowser();
  }, IDLE_CLOSE_MS);
  idleTimer.unref();
}

export async function closePdfBrowser() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const p = browserPromise;
  browserPromise = null;
  if (p) await p.then((b) => b.close()).catch(() => undefined);
}

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (active >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiters.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiters.shift()?.();
  }
}

const cache = new Map<string, Buffer>();

/**
 * Renders a full HTML document (A4, its own @page rules) to PDF bytes. `cacheKey` must change
 * whenever the output would (e.g. id + cancelled time + business update time).
 */
export async function renderPdf(html: string, opts: { cacheKey?: string; log?: FastifyBaseLogger } = {}): Promise<Buffer> {
  const { cacheKey } = opts;
  if (cacheKey) {
    const hit = cache.get(cacheKey);
    if (hit) {
      cache.delete(cacheKey); // LRU: move to the end
      cache.set(cacheKey, hit);
      return hit;
    }
  }
  const pdf = await withSlot(async () => {
    if (idleTimer) clearTimeout(idleTimer);
    const browser = await getBrowser();
    const context = await browser.newContext({ offline: true });
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        const page = await context.newPage();
        // data: URIs are never routed; anything else (http, file) is refused.
        await page.route('**/*', (route) => route.abort());
        await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
        await page.evaluate('document.fonts.ready.then(() => true)');
        return page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
      })();
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('PDF render timed out')), RENDER_TIMEOUT_MS);
      });
      return await Promise.race([work, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
      await context.close().catch(() => undefined);
      scheduleIdleClose();
    }
  });
  if (cacheKey) {
    cache.set(cacheKey, pdf);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  }
  return pdf;
}
