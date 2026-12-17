import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { auth, isAdminEmail } from '../auth';
import { db } from '../db';
import { account, user } from '../db/schema';
import { deleteOwnAccount } from '../services/account-delete';
import { requireUser } from '../session';

/** Users may only pick couple or vendor themselves; admin is granted by an admin. */
const setRoleBody = z.object({ role: z.enum(['couple', 'vendor']) });
const deleteBody = z.object({ confirm: z.literal('מחיקה'), password: z.string().max(200).optional() });

export async function meRoutes(app: FastifyInstance) {
  /** Sets the user's role once (the choice made on the first screen). */
  app.post('/api/me/role', async (request, reply) => {
    const current = await requireUser(request, reply);
    if (!current) return;

    const parsed = setRoleBody.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid role' });

    const [updated] = await db
      .update(user)
      .set({ role: parsed.data.role })
      .where(and(eq(user.id, current.id), isNull(user.role)))
      .returning({ role: user.role });

    if (!updated) {
      // Role already set — not an error if it's the same one.
      const [existing] = await db.select({ role: user.role }).from(user).where(eq(user.id, current.id));
      if (existing?.role === parsed.data.role) return { role: existing.role };
      return reply.status(409).send({ error: 'Role already set' });
    }
    return { role: updated.role };
  });

  /**
   * Deletes the signed-in user's account and what it owns (store rules: deletion inside the app).
   * Email + password accounts confirm with the password; social-only accounts with the word only.
   */
  app.post('/api/me/delete-account', async (request, reply) => {
    const current = await requireUser(request, reply);
    if (!current) return;
    const parsed = deleteBody.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'כתבו "מחיקה" כדי לאשר' });
    if (current.role === 'admin' || isAdminEmail(current.email)) {
      return reply.status(403).send({ error: 'חשבון מנהל לא נמחק מכאן' });
    }
    const [credential] = await db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, current.id), eq(account.providerId, 'credential')))
      .limit(1);
    if (credential) {
      if (!parsed.data.password) return reply.status(400).send({ error: 'הזינו את הסיסמה', field: 'password' });
      const ok = await auth.api
        .verifyPassword({ body: { password: parsed.data.password }, headers: fromNodeHeaders(request.headers) })
        .then(() => true)
        .catch(() => false);
      if (!ok) return reply.status(400).send({ error: 'הסיסמה שגויה', field: 'password' });
    }
    await deleteOwnAccount(current.id, request.log);
    return { ok: true };
  });
}
