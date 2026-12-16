/**
 * Demo tools for customer presentations. Only registered when DEMO_TOOLS=true.
 * Reset is limited to demo accounts (…@demo.soon): real accounts are never touched.
 */
import type { FastifyInstance } from 'fastify';

import { seedDemo } from '../db/demo-data';
import { getUser } from '../session';

let running: Promise<string> | null = null;
let lastReset = 0;
const RESET_COOLDOWN_MS = 60_000;

/** Re-create the demo data (also used by the admin testing tools). One run at a time; a second call waits for the first. */
export function runSeedDemo(): Promise<string> {
  running ??= seedDemo().finally(() => (running = null));
  return running;
}

export async function demoRoutes(app: FastifyInstance) {
  app.post('/api/demo/reset', async (request, reply) => {
    const u = await getUser(request);
    // Sign-up refuses …@demo.soon (auth.ts), so only the seeded demo accounts pass this check.
    if (!u?.email.endsWith('@demo.soon')) return reply.status(403).send({ error: 'Demo accounts only' });
    if (!running && Date.now() - lastReset < RESET_COOLDOWN_MS) {
      return reply.status(429).send({ error: 'הנתונים אופסו לפני רגע. נסו שוב בעוד דקה.' });
    }
    lastReset = Date.now();
    const summary = await runSeedDemo();
    request.log.info({ summary }, 'demo data reset');
    return { ok: true };
  });
}
