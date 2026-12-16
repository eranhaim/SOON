/**
 * In-app guides (tours): which ones the signed-in user already saw, and whether they turned
 * all of them off. Kept on the server so a tour shows once per user, not once per device.
 */
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { db } from '../db';
import { userGuide } from '../db/schema';
import { parseBody, requireUser } from '../session';

/** Guide keys are short slugs (lib/guides.ts in the app), e.g. "vendor-calendar". */
const guideKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const MAX_SEEN = 200;

const guidesPatch = z
  .object({
    /** Keys to add to the seen list. */
    seen: z.array(guideKey).max(50).optional(),
    off: z.boolean().optional(),
    /** Show every tour again (clears seen and off; applied before `seen` / `off`). */
    reset: z.boolean().optional(),
  })
  .strict();

type GuideState = { off: boolean; seen: string[] };

async function stateOf(userId: string): Promise<GuideState> {
  const [row] = await db.select({ off: userGuide.off, seen: userGuide.seen }).from(userGuide).where(eq(userGuide.userId, userId));
  return row ?? { off: false, seen: [] };
}

export async function guideRoutes(app: FastifyInstance) {
  app.get('/api/me/guides', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    return stateOf(user.id);
  });

  app.patch('/api/me/guides', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const body = await parseBody(guidesPatch, request.body, reply);
    if (!body) return;

    const add = [...new Set(body.seen ?? [])];
    const addSql = sql`array[${sql.join(
      add.map((k) => sql`${k}`),
      sql`, `,
    )}]::text[]`;
    const baseSeen = body.reset ? sql`'{}'::text[]` : sql`${userGuide.seen}`;
    const baseOff = body.reset ? sql`false` : sql`${userGuide.off}`;
    const [row] = await db
      .insert(userGuide)
      .values({ userId: user.id, off: body.off ?? false, seen: add.slice(0, MAX_SEEN) })
      .onConflictDoUpdate({
        target: userGuide.userId,
        set: {
          // Union without duplicates, capped so the list cannot grow without bound.
          seen: sql`(array(select distinct k from unnest(${baseSeen} || ${addSql}) as t(k) order by k))[1:${sql.raw(String(MAX_SEEN))}]`,
          off: body.off === undefined ? baseOff : sql`${body.off}`,
          updatedAt: new Date(),
        },
      })
      .returning({ off: userGuide.off, seen: userGuide.seen });
    return row ?? stateOf(user.id);
  });
}
