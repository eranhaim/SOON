import { expoClient } from '@better-auth/expo/client';
import { inferAdditionalFields } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import * as SecureStore from 'expo-secure-store';

import type { UserRole } from '@soon/shared';

import { API_URL } from './config';

/**
 * On iOS/Android the session is kept in SecureStore; on web the client falls back to
 * regular cookies (expoClient is a pass-through there).
 */
export const authClient = createAuthClient({
  baseURL: API_URL,
  fetchOptions: { credentials: 'include' },
  plugins: [
    expoClient({ scheme: 'soon', storagePrefix: 'soon', storage: SecureStore }),
    inferAdditionalFields({
      user: {
        role: { type: 'string', required: false, input: false },
        phone: { type: 'string', required: false, input: false },
      },
    }),
  ],
});

/**
 * The admin panel's own session (server: adminAuth at /api/admin-auth, cookie prefix
 * "soon-admin"). It lives next to the app session, so /admin and the couple / vendor app can be
 * signed in at the same time without replacing each other.
 */
export const adminAuthClient = createAuthClient({
  baseURL: API_URL,
  basePath: '/api/admin-auth',
  fetchOptions: { credentials: 'include' },
  plugins: [
    expoClient({ scheme: 'soon', storagePrefix: 'soon-admin', cookiePrefix: 'soon-admin', storage: SecureStore }),
    inferAdditionalFields({
      user: {
        role: { type: 'string', required: false, input: false },
        phone: { type: 'string', required: false, input: false },
      },
    }),
  ],
});

export type SessionUser = typeof authClient.$Infer.Session.user & { role?: UserRole | null };
