import { defineConfig } from '@playwright/test';

/**
 * SOON end-to-end tests. They run against an isolated stack on this machine:
 * a throw-away Postgres (Docker, port 5544), the API (4310) and the web export (8310).
 * Run: `npm test` in /e2e. Set E2E_AI=1 to include the Claude contract-edit test (costs money).
 */
const BASE = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:8310';

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    viewport: { width: 430, height: 932 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/start-api.mjs',
      url: 'http://127.0.0.1:4310/health',
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'node scripts/serve-web.mjs',
      url: `${BASE}/health`,
      timeout: 600_000,
      reuseExistingServer: false,
    },
  ],
});
