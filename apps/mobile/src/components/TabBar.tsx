import { Tabs } from 'expo-router';

import { colors } from '@/theme/tokens';

/**
 * Section navigator of the couple / vendor apps. It keeps each section's screen (and its
 * scroll / state) alive; the visible bottom bar is drawn by AppChrome on every page, so the
 * navigator's own bar is hidden.
 */
export function AppTabs({ tabs }: { tabs: string[] }) {
  return (
    <Tabs
      tabBar={() => null}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.background } }}>
      {tabs.map((name) => (
        <Tabs.Screen key={name} name={name} />
      ))}
    </Tabs>
  );
}
