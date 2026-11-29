import { Stack } from 'expo-router';
import { View } from 'react-native';

import { AdminBar } from '@/components/AdminBar';
import { AdminLogin } from '@/components/AdminLogin';
import { Loading } from '@/components/Screen';
import { homeForRole, useAdminSession, useSessionUser } from '@/lib/session';
import { colors } from '@/theme/tokens';

/**
 * Admin area (spec §17). The server enforces admin on every /api/admin call too.
 * The admin panel has its own session (adminAuthClient), separate from the couple / vendor
 * session: signing in here does not sign the app out, and the reverse.
 * The bar holds the top safe area, so admin screens use <Screen edges={[]}>.
 */
export default function AdminLayout() {
  const admin = useAdminSession();
  const app = useSessionUser();
  if (admin.isPending && !admin.session) return <Loading />;
  if (!admin.isAdmin) {
    return <AdminLogin backTo={app.session ? homeForRole(app.role) : undefined} onSignedIn={() => admin.refetch()} />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AdminBar />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </View>
  );
}
