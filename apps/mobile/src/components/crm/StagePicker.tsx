import Feather from '@expo/vector-icons/Feather';
import { Pressable, StyleSheet, View } from 'react-native';

import { LEAD_PIPELINE, LEAD_STATUS_LABELS, type LeadListItem, type LeadStatus } from '@soon/shared';

import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { STATUS_TONE } from './LeadRow';

const SIDE_EXITS: LeadStatus[] = ['pending', 'lost', 'cancelled'];

/** Move a client to another stage from the list: the pipeline in order, then the side exits. */
export function StagePicker({ lead, onPick, onClose }: { lead: LeadListItem | null; onPick: (s: LeadStatus) => void; onClose: () => void }) {
  return (
    <Sheet visible={lead != null} onClose={onClose} eyebrow="שינוי שלב" title={lead?.clientName ?? ''}>
      <View style={styles.list}>
        {LEAD_PIPELINE.map((s, i) => (
          <Option key={s} status={s} index={i + 1} current={lead?.status === s} onPress={() => onPick(s)} />
        ))}
      </View>
      <View style={styles.list}>
        {SIDE_EXITS.map((s) => (
          <Option key={s} status={s} current={lead?.status === s} onPress={() => onPick(s)} />
        ))}
      </View>
    </Sheet>
  );
}

function Option({ status, index, current, onPress }: { status: LeadStatus; index?: number; current: boolean; onPress: () => void }) {
  const tone = STATUS_TONE[status];
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: current }}
      onPress={current ? undefined : onPress}
      style={({ pressed }) => [styles.option, pressed && !current && { backgroundColor: colors.offWhite }]}>
      <View style={[styles.badge, { backgroundColor: tone.bg }]}>
        {index ? (
          <Text variant="caption" color={tone.fg} style={{ fontFamily: fonts.bodyMedium }}>
            {index}
          </Text>
        ) : (
          <View style={[styles.dot, { backgroundColor: tone.fg }]} />
        )}
      </View>
      <Text variant="body" style={{ flex: 1, fontFamily: current ? fonts.bodyMedium : fonts.body }} color={current ? colors.accent : colors.ink}>
        {LEAD_STATUS_LABELS[status]}
      </Text>
      {current ? <Feather name="check" size={18} color={colors.accent} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: {
    borderRadius: radius.md,
    borderWidth: hairline,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 50,
    paddingHorizontal: space.md,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
