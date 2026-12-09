// Serves the Expo web export for the E2E run, like production: static files with an SPA
// fallback, and /api, /s, /health sent to the E2E API. Builds the export when it is missing
// (or with E2E_REBUILD=1).
import { execSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.join(root, 'e2e/.web-dist');
const PORT = Number(process.env.E2E_WEB_PORT ?? 8310);
const API = Number(process.env.E2E_API_PORT ?? 4310);
const ORIGIN = `http://127.0.0.1:${PORT}`;

if (!existsSync(path.join(dist, 'index.html')) || process.env.E2E_REBUILD === '1') {
  console.log('[e2e] building the web app (expo export)…');
  execSync(`npx expo export --platform web --output-dir "${dist}" --clear`, {
    cwd: path.join(root, 'apps/mobile'),
    env: { ...process.env, EXPO_PUBLIC_API_URL: ORIGIN },
    stdio: 'inherit',
  });
}
if (process.argv.includes('--build-only')) process.exit(0);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', ORIGIN);
    if (/^\/(api|s|health)(\/|$)/.test(url.pathname)) {
      const up = http.request(
        { host: '127.0.0.1', port: API, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'http' } },
        (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        },
      );
      up.on('error', () => {
        res.writeHead(502);
        res.end('API down');
      });
      req.pipe(up);
      return;
    }
    let file = path.join(dist, decodeURIComponent(url.pathname));
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
      const html = `${file}.html`;
      file = existsSync(html) ? html : path.join(dist, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  })
  .listen(PORT, '127.0.0.1', () => console.log(`[e2e] web on ${ORIGIN}`));
