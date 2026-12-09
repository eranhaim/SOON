// Starts an isolated SOON API for the E2E run:
// a fresh Postgres in Docker (tmpfs, no data kept), migrations + seeds, then the server.
// Nothing here touches the developer database (5432) or the dev server (4000).
import { execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const server = path.join(root, 'apps/server');
const DB = 'soon-e2e-db';
const DB_PORT = process.env.E2E_DB_PORT ?? '5544';
const API_PORT = process.env.E2E_API_PORT ?? '4310';
const WEB = process.env.E2E_WEB_URL ?? 'http://127.0.0.1:8310';

const sh = (cmd) => execSync(cmd, { stdio: 'pipe' }).toString().trim();

try {
  sh(`docker rm -f ${DB}`);
} catch {}
sh(
  `docker run -d --name ${DB} -e POSTGRES_USER=soon -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=soon ` +
    `-p 127.0.0.1:${DB_PORT}:5432 --tmpfs /var/lib/postgresql/data postgres:17-alpine`,
);
for (let i = 0; ; i++) {
  try {
    sh(`docker exec ${DB} pg_isready -U soon -d soon -h 127.0.0.1`);
    break;
  } catch {
    if (i > 60) throw new Error('E2E Postgres did not start');
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** The AI key is used only when E2E_AI=1 (it costs money). Read from the user's secrets file. */
function aiKey() {
  if (process.env.E2E_AI !== '1') return '';
  const file = process.env.SECRETS_FILE ?? path.join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.claude/secrets.env');
  if (!existsSync(file)) return '';
  const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ANTHROPIC_API_KEY='));
  return line ? line.slice('ANTHROPIC_API_KEY='.length).replace(/^["']|["']$/g, '') : '';
}

const env = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: API_PORT,
  HOST: '127.0.0.1',
  DATABASE_URL: `postgres://soon:e2e@127.0.0.1:${DB_PORT}/soon`,
  BETTER_AUTH_URL: WEB,
  BETTER_AUTH_SECRET: randomBytes(24).toString('hex'),
  WEB_ORIGINS: WEB,
  PAYMENTS_TEST_MODE: 'true',
  ANTHROPIC_API_KEY: aiKey(),
  STORAGE_PREFIX: 'e2e',
  // No Upay, S3, Google or Apple in the E2E stack.
  UPAY_EMAIL: '',
  UPAY_PASSWORD: '',
  UPAY_KEY: '',
  S3_ENDPOINT: '',
  GOOGLE_CLIENT_ID: '',
  APPLE_CLIENT_ID: '',
  ADMIN_PASSWORD: '',
};

const tsx = path.join(root, 'node_modules/tsx/dist/cli.mjs');
execSync(`node "${tsx}" src/migrate.ts`, { cwd: server, env, stdio: 'inherit' });
const child = spawn(process.execPath, [tsx, 'src/index.ts'], { cwd: server, env, stdio: 'inherit' });
const stop = () => {
  child.kill();
  try {
    sh(`docker rm -f ${DB}`);
  } catch {}
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => {
  try {
    sh(`docker rm -f ${DB}`);
  } catch {}
  process.exit(code ?? 0);
});
