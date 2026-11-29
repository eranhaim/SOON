import { Stack } from 'expo-router';
import { View } from 'react-native';

import { AdminBar } from '@/components/AdminBar';
import { AdminLogin } from '@/components/AdminLogin';
import { Loading } from '@/components/Screen';
import { homeForRole, useSessionUser } from '@/lib/session';
import { colors } from '@/theme/tokens';

/**
 * Admin area (spec §17). The server enforces admin on every /api/admin call too.
 * Visitors who are not signed in as an admin get the admin login (password only).
 * The bar holds the top safe area, so admin screens use <Screen edges={[]}>.
 */
export default function AdminLayout() {
  const { session, role, isPending, refetch } = useSessionUser();
  if (isPending && !session) return <Loading />;
  if (!session || role !== 'admin') {
    return <AdminLogin backTo={session ? homeForRole(role) : undefined} onSignedIn={() => refetch()} />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AdminBar />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </View>
  );
}
