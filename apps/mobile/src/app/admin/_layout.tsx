import { Redirect, Stack } from 'expo-router';
import { View } from 'react-native';

import { AdminBar } from '@/components/AdminBar';
import { Loading } from '@/components/Screen';
import { homeForRole, useSessionUser } from '@/lib/session';
import { colors } from '@/theme/tokens';

/**
 * Admin area (spec §17). The server enforces admin on every /api/admin call too.
 * The bar holds the top safe area, so admin screens use <Screen edges={[]}>.
 */
export default function AdminLayout() {
  const { session, role, isPending } = useSessionUser();
  if (isPending) return <Loading />;
  if (!session) return <Redirect href="/choose-role" />;
  if (role !== 'admin') return <Redirect href={homeForRole(role)} />;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <AdminBar />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </View>
  );
}
