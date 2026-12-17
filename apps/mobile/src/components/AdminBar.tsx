import Feather from '@expo/vector-icons/Feather';
import { router, usePathname, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAdminSession } from '@/lib/session';
import { colors, fonts, hairline, radius, shadow, space } from '@/theme/tokens';

import { Logo } from './Logo';
import { SignOutButton } from './SignOut';
import { Text } from './Text';
import type { IconName } from './ui';

const SECTIONS: { href: string; label: string; icon: IconName; match?: (path: string) => boolean }[] = [
  { href: '/admin', label: 'ספקים', icon: 'briefcase', match: (p) => p === '/admin' || p.startsWith('/admin/vendors') },
  { href: '/admin/users', label: 'משתמשים', icon: 'users' },
  { href: '/admin/couples', label: 'זוגות', icon: 'heart' },
  { href: '/admin/reports', label: 'דיווחים', icon: 'flag' },
  { href: '/admin/templates', label: 'תבניות', icon: 'layout' },
  { href: '/admin/settings', label: 'הגדרות', icon: 'settings' },
];

/**
 * Top bar of the admin panel (mounted once in the admin layout): brand, the sections and the
 * account (email + sign-out). Wide screens: one row. Phones: sections scroll under the brand.
 */
export function AdminBar() {
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user } = useAdminSession();
  const wide = width >= 960;

  const nav = SECTIONS.map((s) => {
    const active = s.match ? s.match(path) : path === s.href;
    return (
      <Pressable
        key={s.href}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        onPress={() => router.replace(s.href as Href)}
        style={({ pressed }) => [styles.item, active && styles.itemOn, pressed && !active && styles.itemPressed]}>
        <Feather name={s.icon} size={15} color={active ? colors.accent : colors.inkSoft} />
        <Text variant="label" color={active ? colors.accent : colors.inkSoft} style={active ? { fontFamily: fonts.bodyMedium } : undefined}>
          {s.label}
        </Text>
      </Pressable>
    );
  });

  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.inner}>
        <View style={styles.top}>
          <Pressable accessibilityRole="link" accessibilityLabel="ניהול SOON" onPress={() => router.replace('/admin')} style={styles.brand}>
            <Logo size={17} />
            <View style={styles.badge}>
              <Text variant="caption" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
                ניהול
              </Text>
            </View>
          </Pressable>

          {wide ? (
            <View accessibilityRole="tablist" style={styles.navWide}>
              {nav}
            </View>
          ) : (
            <View style={{ flex: 1 }} />
          )}

          <View style={styles.account}>
            {wide && user ? (
              <Text variant="caption" color={colors.inkMuted} numberOfLines={1} style={{ maxWidth: 220 }}>
                {user.email}
              </Text>
            ) : null}
            <SignOutButton admin label={width >= 400} />
          </View>
        </View>

        {!wide ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.navRow} accessibilityRole="tablist">
            {nav}
          </ScrollView>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colors.surface, borderBottomWidth: hairline, borderBottomColor: colors.line, ...shadow.sm, zIndex: 10 },
  inner: { width: '100%', maxWidth: 1200, alignSelf: 'center', paddingHorizontal: space.lg },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: 60 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.accentSoft },
  navWide: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  navRow: { gap: 4, paddingBottom: space.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
  itemOn: { backgroundColor: colors.accentSoft },
  itemPressed: { backgroundColor: colors.offWhite },
  account: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
