import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Text } from '../Text';

/** A titled block on the client screen, with an optional text action ("עריכה"). */
export function LeadSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: { label: string; onPress: () => void };
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <Text variant="h3" style={{ flex: 1 }}>
          {title}
        </Text>
        {action ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={action.onPress} style={({ pressed }) => pressed && { opacity: 0.5 }}>
            <Text variant="bodySmall" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
              {action.label}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** Label / value line inside a section. */
export function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <View style={styles.fact}>
      <Text variant="bodySmall" color={colors.inkSoft} style={styles.factLabel}>
        {label}
      </Text>
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
          {value}
        </Text>
        {note ? (
          <Text variant="caption" color={colors.inkMuted}>
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: space.md,
    padding: space.md + 4,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: 2 },
  factLabel: { width: 104 },
});
