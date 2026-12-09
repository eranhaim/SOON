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

/** "Not legal advice; the signature is documented but not a certified e-signature." */
export function LegalNote() {
  return (
    <View style={styles.note}>
      <Text variant="caption" color={colors.inkSoft}>
        {LEGAL_DISCLAIMER}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill },
  note: { padding: space.md, borderRadius: radius.sm, backgroundColor: colors.offWhite },
});
