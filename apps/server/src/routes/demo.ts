/**
 * Demo tools for customer presentations. Only registered when DEMO_TOOLS=true.
 * Reset is limited to demo accounts (…@demo.soon): real accounts are never touched.
 */
import type { FastifyInstance } from 'fastify';

import { seedDemo } from '../db/demo-data';
import { getUser } from '../session';

let running: Promise<string> | null = null;

/** Re-create the demo data (also used by the admin testing tools). One run at a time; a second call waits for the first. */
export function runSeedDemo(): Promise<string> {
  running ??= seedDemo().finally(() => (running = null));
  return running;
}

export async function demoRoutes(app: FastifyInstance) {
  app.post('/api/demo/reset', async (request, reply) => {
    const u = await getUser(request);
    if (!u?.email.endsWith('@demo.soon')) return reply.status(403).send({ error: 'Demo accounts only' });
    const summary = await runSeedDemo();
    request.log.info({ summary }, 'demo data reset');
    return { ok: true };
  });
}
