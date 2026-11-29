import Feather from '@expo/vector-icons/Feather';
import { Fragment } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { colors, fonts, space } from '@/theme/tokens';

import { Text } from '../Text';

export type StageTab = { key: string; label: string; count: number; /** Part of the ordered pipeline (drawn with arrows between). */ step?: boolean };

/**
 * The pipeline as a row of stages with their counts. Arrows sit only between real pipeline
 * steps, so the order reads at a glance; side lists (all, on hold, closed) stand apart.
 */
export function StageTabs({ tabs, value, onChange }: { tabs: StageTab[]; value: string; onChange: (key: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wrap} accessibilityRole="tablist">
      {tabs.map((t, i) => {
        const on = t.key === value;
        const next = tabs[i + 1];
        const arrow = !!t.step && !!next?.step;
        // A thin rule where the ordered pipeline starts or ends.
        const sep = !!next && !!t.step !== !!next.step;
        return (
          <Fragment key={t.key}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${t.label}: ${t.count}`}
              onPress={() => onChange(t.key)}
              style={({ pressed }) => [styles.tab, pressed && { opacity: 0.6 }]}>
              <Text style={[styles.count, { color: on ? colors.accent : t.count ? colors.ink : colors.inkMuted }]}>{t.count}</Text>
              <Text variant="caption" color={on ? colors.accent : colors.inkSoft} style={on ? { fontFamily: fonts.bodyMedium } : undefined}>
                {t.label}
              </Text>
              <View style={[styles.bar, on && styles.barOn]} />
            </Pressable>
            {arrow ? <Feather name="chevron-left" size={14} color={colors.stoneDeep} style={{ marginTop: 10 }} /> : null}
            {sep ? <View style={styles.sep} /> : null}
          </Fragment>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.lg },
  tab: { alignItems: 'center', minWidth: 56, paddingTop: 2, gap: 1 },
  count: { fontFamily: fonts.bodyMedium, fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
  bar: { alignSelf: 'stretch', height: 2, marginTop: 6, borderRadius: 1, backgroundColor: 'transparent' },
  barOn: { backgroundColor: colors.accent },
  sep: { width: 1, height: 32, marginTop: 6, marginHorizontal: space.xs, backgroundColor: colors.line },
});
