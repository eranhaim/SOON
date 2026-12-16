import { betterAuth } from 'better-auth';
import { APIError, getSessionFromCtx } from 'better-auth/api';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { expo } from '@better-auth/expo';
import { and, eq, lt } from 'drizzle-orm';

import { db } from './db';
import * as schema from './db/schema';
import { env, isDev } from './env';

/**
 * Users whose Google / Apple sign-in was just linked into an existing account with an
 * unproven email (email + password sign-up, no verification). The provider proved that the
 * person owns the email, so a password set by whoever signed up first must not keep access.
 * Filled in the account "before" hook (the user row is still unverified there) and handled in
 * the "after" hook (Better Auth runs it once the link is saved).
 */
const unprovenLinks = new Set<string>();

export function isAdminEmail(email: string | undefined | null) {
  return Boolean(email && env.ADMIN_EMAILS.includes(email.trim().toLowerCase()));
}

/** The app's deep-link scheme (apps/mobile/app.json → expo.scheme). */
const APP_SCHEME = 'soon://';

const socialProviders: Parameters<typeof betterAuth>[0]['socialProviders'] = {};
if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
  socialProviders.google = {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    // Couples often have a personal and a work Google account: always let them choose.
    prompt: 'select_account',
  };
}
if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
  socialProviders.apple = {
    clientId: env.APPLE_CLIENT_ID,
    clientSecret: env.APPLE_CLIENT_SECRET,
    appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER,
  };
}

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  trustedOrigins: [
    APP_SCHEME,
    ...env.WEB_ORIGINS,
    'https://appleid.apple.com',
    // Expo Go / dev client deep links — development only.
    ...(isDev ? ['exp://', 'exp://**'] : []),
  ],
  // Temporary sign-in method until Google-only login: email + password, no email verification.
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: 6,
  },
  user: {
    additionalFields: {
      // Set by our own onboarding endpoint, never directly by the client at sign-up.
      role: { type: 'string', required: false, input: false },
      phone: { type: 'string', required: false, input: false },
      // Returned in the session so a blocked user sees "החשבון הושעה" with the reason.
      bannedAt: { type: 'date', required: false, input: false },
      bannedReason: { type: 'string', required: false, input: false },
    },
  },
  advanced: {
    ipAddress: {
      // Requests pass the host Caddy (which sets X-Forwarded-For to the visitor and ignores
      // what the visitor sends) and the web container's Caddy (which adds the Docker address).
      // Skipping these private hops gives the visitor's own IP, so sign-in rate limits are
      // per visitor instead of one bucket for everybody.
      trustedProxies: ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1/128', 'fc00::/7'],
    },
  },
  account: {
    accountLinking: {
      // Signing in with Google to an email that already has an account links Google to it,
      // even though SOON never verified that email (see unprovenLinks for the safety part).
      // Deprecated in Better Auth 1.7; when it is removed, such sign-ins fall back to the
      // "account_not_linked" message and the explicit "connect Google" row in settings.
      requireLocalEmailVerified: false,
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Emails in ADMIN_EMAILS become admins on first sign-in.
        // (Existing accounts: scripts/grant-admin.ts.)
        before: async (u) => {
          // …@demo.soon is reserved for the seeded demo accounts (they may reset the demo data).
          if (u.email.trim().toLowerCase().endsWith('@demo.soon')) {
            throw new APIError('BAD_REQUEST', { message: 'כתובת האימייל הזו שמורה. נסו כתובת אחרת.' });
          }
          const name = (u.name ?? '').trim();
          if (name.length < 2) throw new APIError('BAD_REQUEST', { message: 'נא למלא שם' });
          return { data: { ...u, name, role: isAdminEmail(u.email) ? 'admin' : null } };
        },
      },
    },
    account: {
      create: {
        before: async (acc, ctx) => {
          unprovenLinks.delete(acc.userId); // a mark left by a link that failed to save
          if (acc.providerId === 'credential' || !ctx) return;
          // A brand-new user is not committed yet, so it is not found here: nothing to do.
          const [u] = await db.select({ verified: schema.user.emailVerified }).from(schema.user).where(eq(schema.user.id, acc.userId));
          if (!u || u.verified) return;
          // "Connect Google" from settings: the signed-in owner already proved the password.
          const current = await getSessionFromCtx(ctx).catch(() => null);
          if (current?.user.id === acc.userId) return;
          unprovenLinks.add(acc.userId);
        },
        after: async (acc) => {
          if (!unprovenLinks.delete(acc.userId)) return;
          // Drop the unproven password and every session opened with it (not the new one).
          const linkedAt = acc.createdAt ?? new Date();
          await db
            .delete(schema.account)
            .where(and(eq(schema.account.userId, acc.userId), eq(schema.account.providerId, 'credential')));
          await db.delete(schema.session).where(and(eq(schema.session.userId, acc.userId), lt(schema.session.createdAt, linkedAt)));
        },
      },
    },
  },
  socialProviders,
  plugins: [expo()],
});

export const enabledSocialProviders = Object.keys(socialProviders);

/**
 * The admin panel's own session: its own endpoint (/api/admin-auth) and cookie prefix, so an
 * admin sign-in at /admin does not replace a couple / vendor session in the same browser, and
 * the reverse. Password sign-in only (no sign-up), and only for admin accounts.
 */
export const adminAuth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  basePath: '/api/admin-auth',
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  trustedOrigins: [APP_SCHEME, ...env.WEB_ORIGINS, ...(isDev ? ['exp://', 'exp://**'] : [])],
  emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 6 },
  user: {
    additionalFields: {
      role: { type: 'string', required: false, input: false },
      phone: { type: 'string', required: false, input: false },
      bannedAt: { type: 'date', required: false, input: false },
    },
  },
  advanced: {
    cookiePrefix: 'soon-admin',
    ipAddress: { trustedProxies: ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1/128', 'fc00::/7'] },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (s) => {
          const [u] = await db.select({ role: schema.user.role, bannedAt: schema.user.bannedAt }).from(schema.user).where(eq(schema.user.id, s.userId));
          if (u?.role !== 'admin' || u.bannedAt) return false;
        },
      },
    },
  },
  plugins: [expo()],
});
