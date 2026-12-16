import Feather from '@expo/vector-icons/Feather';
import { StyleSheet, View } from 'react-native';

import { CONTRACT_STATUS_LABELS, LEGAL_DISCLAIMER, type ContractStatus } from '@soon/shared';

import { colors, fonts, radius, space } from '@/theme/tokens';

import { Text } from '../Text';

const TONES: Record<ContractStatus, { bg: string; fg: string }> = {
  draft: { bg: colors.stone, fg: colors.inkSoft },
  sent: { bg: colors.goldSoft, fg: '#7A5A22' },
  signed: { bg: colors.successSoft, fg: colors.success },
  cancelled: { bg: colors.dangerSoft, fg: colors.danger },
};

export function ContractStatusPill({ status }: { status: ContractStatus }) {
  const t = TONES[status];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }]}>
      <Text variant="caption" color={t.fg} style={{ fontFamily: fonts.bodyMedium }}>
        {CONTRACT_STATUS_LABELS[status]}
      </Text>
    </View>
  );
}

/** One quiet line: the final wording is the business's responsibility. */
export function LegalNote() {
  return (
    <View style={styles.note}>
      <Feather name="info" size={13} color={colors.inkMuted} />
      <Text variant="caption" color={colors.inkMuted} style={{ flex: 1 }}>
        {LEGAL_DISCLAIMER}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill },
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2, paddingHorizontal: space.xs },
});
