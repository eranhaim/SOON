import Feather from '@expo/vector-icons/Feather';
import { router, usePathname, type Href } from 'expo-router';
import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSessionUser } from '@/lib/session';
import { useUnreadCount } from '@/lib/unread';
import { colors, fonts, space } from '@/theme/tokens';

import { CountBadge } from './CountBadge';
import { GuideTarget } from './GuideTarget';
import { Logo } from './Logo';
import { SignOutButton } from './SignOut';
import { Text } from './Text';
import type { IconName } from './ui';

type Tab = { href: string; title: string; icon: IconName; match: (path: string) => boolean; unreadBadge?: boolean };

const startsWithAny = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

/** Couple sections. Every couple page lights up the section it belongs to. */
const COUPLE_TABS: Tab[] = [
  { href: '/couple', title: 'בית', icon: 'home', match: (p) => p === '/couple' },
  { href: '/couple/explore', title: 'חיפוש', icon: 'search', match: (p) => startsWithAny(p, ['/couple/explore', '/couple/vendors', '/v']) },
  { href: '/couple/saved', title: 'שמורים', icon: 'heart', match: (p) => startsWithAny(p, ['/couple/saved', '/couple/board', '/couple/compare']) },
  { href: '/couple/planning', title: 'תכנון', icon: 'grid', match: (p) => startsWithAny(p, ['/couple/planning', '/couple/advisor']) },
  {
    href: '/couple/profile',
    title: 'פרופיל',
    icon: 'user',
    match: (p) => startsWithAny(p, ['/couple/profile', '/couple/wedding-details', '/couple/community', '/couple/chat', '/messages']),
  },
];

/** Vendor sections. */
const VENDOR_TABS: Tab[] = [
  { href: '/vendor', title: 'דשבורד', icon: 'home', match: (p) => p === '/vendor' },
  { href: '/vendor/calendar', title: 'יומן', icon: 'calendar', match: (p) => startsWithAny(p, ['/vendor/calendar']) },
  { href: '/vendor/leads', title: 'לקוחות', icon: 'users', match: (p) => startsWithAny(p, ['/vendor/leads', '/vendor/lead']) },
  { href: '/vendor/messages', title: 'הודעות', icon: 'message-circle', unreadBadge: true, match: (p) => startsWithAny(p, ['/vendor/messages', '/messages']) },
  {
    href: '/vendor/business',
    title: 'העסק',
    icon: 'briefcase',
    match: (p) =>
      startsWithAny(p, [
        '/vendor/business',
        '/vendor/profile',
        '/vendor/settings',
        '/vendor/subscription',
        '/vendor/storefront',
        '/vendor/portfolio',
        '/vendor/packages',
        '/vendor/faq',
        '/vendor/finance',
        '/vendor/document',
        '/vendor/documents',
        '/vendor/stats',
        '/v',
      ]),
  },
];

/** Pages without the app's bars: start / sign-in flow, setup wizards, public guest pages, admin (own bar). */
const NO_CHROME = [/^\/$/, /^\/(choose-role|sign-in|home|privacy|terms)$/, /^\/(i|invite|pay)\//, /^\/admin(\/|$)/, /\/onboarding$/];

type Chrome = { top: boolean; bottom: boolean };
const ChromeContext = createContext<Chrome>({ top: false, bottom: false });

/** Whether the current screen sits between the app bars (they hold the safe areas). */
export const useChrome = () => useContext(ChromeContext);

/** Safe-area edges a screen still needs to pad itself, given the bars around it. */
export function useChromeEdges(edges: ('top' | 'bottom')[]) {
  const chrome = useChrome();
  return edges.filter((e) => !chrome[e]);
}

/**
 * The couple / vendor app frame, mounted once around the root stack: a top app bar (logo +
 * sign-out) and the bottom section bar on every page of the signed-in app, so navigation never
 * disappears on inner pages. The section screens themselves live in the (tabs) navigators.
 */
export function AppChrome({ children }: { children: ReactNode }) {
  const { role } = useSessionUser();
  const path = usePathname();
  const tabs = role === 'couple' ? COUPLE_TABS : role === 'vendor' ? VENDOR_TABS : null;
  const show = tabs != null && !NO_CHROME.some((r) => r.test(path));

  return (
    <ChromeContext.Provider value={show ? BOTH : NONE}>
      <View style={styles.frame}>
        {show ? <AppBar /> : null}
        <View style={{ flex: 1 }}>{children}</View>
        {show ? <BottomBar tabs={tabs} path={path} /> : null}
      </View>
    </ChromeContext.Provider>
  );
}

const BOTH: Chrome = { top: true, bottom: true };
const NONE: Chrome = { top: false, bottom: false };

function AppBar() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.appBar, { paddingTop: insets.top }]}>
      <View style={styles.appBarInner}>
        <Logo size={16} />
        <SignOutButton />
      </View>
    </View>
  );
}

function BottomBar({ tabs, path }: { tabs: Tab[]; path: string }) {
  const insets = useSafeAreaInsets();
  const unread = useUnreadCount();
  return (
    <View style={[styles.bottomBar, { paddingBottom: insets.bottom }]} accessibilityRole="tablist">
      <View style={styles.bottomInner}>
        {tabs.map((t) => {
          const active = t.match(path);
          const color = active ? colors.accent : colors.inkMuted;
          const badge = t.unreadBadge ? unread : 0;
          return (
            <GuideTarget key={t.href} id={`tab:${t.href}`} style={styles.tabSlot}>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={badge ? `${t.title}, ${badge} חדשות` : t.title}
                onPress={() => {
                  if (path !== t.href) router.navigate(t.href as Href);
                }}
                style={styles.tab}>
                <View style={styles.iconWrap}>
                  {active ? <View style={styles.marker} /> : null}
                  <Feather name={t.icon} size={21} color={color} />
                  <CountBadge count={badge} style={styles.badge} />
                </View>
                <Text style={[styles.label, { color }]}>{t.title}</Text>
              </Pressable>
            </GuideTarget>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.background },
  appBar: { backgroundColor: colors.background, zIndex: 5 },
  appBarInner: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
  },
  bottomBar: { backgroundColor: colors.surface, boxShadow: '0 -4px 24px rgba(60, 30, 20, 0.07)', zIndex: 5 },
  bottomInner: { width: '100%', maxWidth: 720, alignSelf: 'center', height: 66, flexDirection: 'row' },
  tabSlot: { flex: 1 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: 6 },
  iconWrap: { alignItems: 'center', justifyContent: 'center', width: 44, height: 28 },
  marker: { position: 'absolute', top: -12, width: 22, height: 3, borderRadius: 2, backgroundColor: colors.accent },
  label: { fontFamily: fonts.bodyMedium, fontSize: 11 },
  badge: { position: 'absolute', top: -6, right: 0 },
});
