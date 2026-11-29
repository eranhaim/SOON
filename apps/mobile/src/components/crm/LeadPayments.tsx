import Feather from '@expo/vector-icons/Feather';
import { StyleSheet, View } from 'react-native';

import { formatAgorot, type LeadDetailDTO } from '@soon/shared';

import { formatDayDots } from '@/lib/dates';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { ProgressBar } from '../Progress';
import { Text } from '../Text';
import { LeadSection } from './LeadSection';

/**
 * Payments of one client: quote, what was paid, and each payment line.
 * Self-contained so the client screen can swap or extend it (e.g. recording a payment).
 */
export function LeadPaymentsSection({ lead: l }: { lead: LeadDetailDTO }) {
  const paid = l.payments.filter((p) => p.paidAt).reduce((a, p) => a + p.amountAgorot, 0);
  const total = l.quotedPriceAgorot ?? 0;
  if (!total && !l.payments.length) {
    return (
      <LeadSection title="תשלומים">
        <Text variant="bodySmall" color={colors.inkMuted}>
          עוד אין הצעת מחיר או תשלומים ללקוח הזה.
        </Text>
      </LeadSection>
    );
  }
  return (
    <LeadSection title="תשלומים">
      <View style={styles.money}>
        <Figure label="הצעת מחיר" value={total ? formatAgorot(total) : 'לא נקבעה'} />
        <Figure label="שולם" value={formatAgorot(paid)} color={paid ? colors.success : colors.inkMuted} />
        {total ? <Figure label="יתרה" value={formatAgorot(Math.max(0, total - paid))} /> : null}
      </View>
      {total ? <ProgressBar value={Math.min(1, paid / total)} color={colors.success} /> : null}
      {l.payments.length ? (
        <View>
          {l.payments.map((p, i) => (
            <View key={p.id} style={[styles.payment, i === l.payments.length - 1 && { borderBottomWidth: 0 }]}>
              <Feather name={p.paidAt ? 'check-circle' : 'circle'} size={16} color={p.paidAt ? colors.success : colors.stoneDeep} />
              <View style={{ flex: 1 }}>
                <Text variant="bodySmall">{p.title}</Text>
                {!p.paidAt && p.dueDate ? (
                  <Text variant="caption" color={colors.inkMuted}>
                    לתשלום עד {formatDayDots(p.dueDate)}
                  </Text>
                ) : null}
              </View>
              <Text variant="bodySmall" color={p.paidAt ? colors.inkSoft : colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
                {formatAgorot(p.amountAgorot)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </LeadSection>
  );
}

function Figure({ label, value, color = colors.ink }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="caption" color={colors.inkSoft}>
        {label}
      </Text>
      <Text style={[styles.figure, { color }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  money: { flexDirection: 'row', gap: space.md },
  figure: { fontFamily: fonts.bodyMedium, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
  payment: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, borderBottomWidth: hairline, borderBottomColor: colors.line },
});
