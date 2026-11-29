/**
 * The built-in admin account behind the /admin login screen (the admin types only a password).
 * Its password lives in the ADMIN_PASSWORD environment variable; at startup the account is
 * created, or its password and admin role are brought back in line with that variable.
 * Hashing and accounts go through Better Auth's own context, so sign-in checks the same hash.
 */
import { eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';

import { ADMIN_LOGIN_EMAIL } from '@soon/shared';

import { auth } from '../auth';
import { db } from '../db';
import { session as sessionTable, user } from '../db/schema';
import { env } from '../env';

/** Same minimum as an admin-set password (adminPasswordSchema). */
const MIN_LENGTH = 8;

export async function syncAdminAccount(log: FastifyBaseLogger) {
  const password = env.ADMIN_PASSWORD;
  if (!password) return;
  if (password.length < MIN_LENGTH) {
    log.warn(`ADMIN_PASSWORD is shorter than ${MIN_LENGTH} characters; the admin login account was not updated`);
    return;
  }

  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(ADMIN_LOGIN_EMAIL, { includeAccounts: true });

  if (!found) {
    const hash = await ctx.password.hash(password);
    const created = await ctx.internalAdapter.createUser(
      { email: ADMIN_LOGIN_EMAIL, name: 'מנהל SOON', emailVerified: true },
      { method: 'admin' },
    );
    await ctx.internalAdapter.linkAccount({ userId: created.id, providerId: 'credential', accountId: created.id, password: hash });
    await db.update(user).set({ role: 'admin' }).where(eq(user.id, created.id));
    log.info({ email: ADMIN_LOGIN_EMAIL }, 'admin login account created');
    return;
  }

  const userId = found.user.id;
  const credential = found.accounts.find((a) => a.providerId === 'credential');
  const samePassword = credential?.password
    ? await ctx.password.verify({ password, hash: credential.password })
    : false;
  const [row] = await db
    .select({ role: user.role, bannedAt: user.bannedAt, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId));
  const wasAdmin = row?.role === 'admin';

  if (!samePassword) {
    const hash = await ctx.password.hash(password);
    if (credential) await ctx.internalAdapter.updatePassword(userId, hash);
    else await ctx.internalAdapter.linkAccount({ userId, providerId: 'credential', accountId: userId, password: hash });
  }
  if (!wasAdmin || row?.bannedAt || !row?.emailVerified) {
    await db
      .update(user)
      .set({ role: 'admin', bannedAt: null, bannedReason: null, emailVerified: true })
      .where(eq(user.id, userId));
  }
  // A new password signs the account out everywhere. So does a promotion: sessions opened
  // before it (e.g. by whoever registered this email as a couple) were not the admin's.
  if (!samePassword || !wasAdmin) {
    await db.delete(sessionTable).where(eq(sessionTable.userId, userId));
    log.info({ email: ADMIN_LOGIN_EMAIL }, 'admin login account updated from ADMIN_PASSWORD');
  }
}
