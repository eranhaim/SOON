import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { formatAgorot, LEAD_STATUS_LABELS, regionLabel, type LeadListItem, type LeadStatus } from '@soon/shared';

import { attentionFor, eventDateLine, type Attention, type AttentionKind } from '@/lib/crm';
import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Text } from '../Text';

/** Text colour per reason: wine for people waiting, red for overdue, brass for dates coming up. */
export const ATTENTION_COLOR: Record<AttentionKind, string> = {
  reply: colors.accent,
  reminder: colors.danger,
  payment: colors.danger,
  receipt: colors.success,
  event: '#7A5A22',
  new: colors.accent,
  scheduled: colors.inkSoft,
};

export function attentionColor(a: Attention) {
  if (a.kind === 'payment' && !a.urgent) return '#7A5A22';
  return ATTENTION_COLOR[a.kind];
}

const BRASS = '#7A5A22';

/** Stage chip colours: wine for new, brass while talking, green once closed, grey for side exits. */
export const STATUS_TONE: Record<LeadStatus, { bg: string; fg: string }> = {
  new: { bg: colors.accentSoft, fg: colors.accent },
  contacted: { bg: colors.goldSoft, fg: BRASS },
  meeting: { bg: colors.goldSoft, fg: BRASS },
  proposal: { bg: colors.goldSoft, fg: BRASS },
  booked: { bg: colors.successSoft, fg: colors.success },
  completed: { bg: colors.offWhite, fg: colors.success },
  pending: { bg: colors.offWhite, fg: colors.inkSoft },
  lost: { bg: colors.offWhite, fg: colors.inkMuted },
  cancelled: { bg: colors.offWhite, fg: colors.inkMuted },
};

/** Still to collect from a closed deal: the quote minus what was paid. */
export function balanceDue(l: LeadListItem): number | null {
  if (l.status !== 'booked' && l.status !== 'completed') return null;
  if (!l.quotedPriceAgorot) return null;
  const left = l.quotedPriceAgorot - l.paidAgorot;
  return left > 0 ? left : null;
}

/**
 * One client in the list: name, why to act now, the event date and place, the balance due,
 * and the stage as a small chip that opens the stage picker.
 */
export function LeadRow({
  lead: l,
  onStage,
  busy,
  last,
}: {
  lead: LeadListItem;
  /** Opens the stage picker for this client. */
  onStage: (lead: LeadListItem) => void;
  /** The stage is being saved. */
  busy?: boolean;
  last?: boolean;
}) {
  const attention = attentionFor(l);
  const place = l.location ?? (l.region ? regionLabel(l.region) : null);
  const facts = [eventDateLine(l.eventDate), place].filter(Boolean).join('  ·  ');
  const balance = balanceDue(l);
  return (
    <View style={[styles.row, last && { borderBottomWidth: 0 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[l.clientName, LEAD_STATUS_LABELS[l.status], attention?.label, balance ? `יתרה ${formatAgorot(balance)}` : null]
          .filter(Boolean)
          .join(', ')}
        onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: l.id } })}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.6 }]}>
        <Text numberOfLines={1} style={styles.name}>
          {l.clientName}
        </Text>
        {attention ? (
          <View style={styles.reason}>
            <View style={[styles.dot, { backgroundColor: attentionColor(attention) }]} />
            <Text variant="bodySmall" numberOfLines={1} color={attentionColor(attention)} style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
              {attention.label}
            </Text>
          </View>
        ) : null}
        <View style={styles.facts}>
          <Text variant="caption" color={colors.inkMuted} numberOfLines={1} style={{ flexShrink: 1 }}>
            {facts}
          </Text>
          {balance ? (
            <Text variant="caption" color={colors.ink} numberOfLines={1} style={styles.balance}>
              {`יתרה ${formatAgorot(balance)}`}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <StatusChip status={l.status} busy={busy} onPress={() => onStage(l)} />
    </View>
  );
}

/** The client's stage; tap to change it. */
export function StatusChip({ status, busy, onPress }: { status: LeadStatus; busy?: boolean; onPress: () => void }) {
  const tone = STATUS_TONE[status];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`שלב: ${LEAD_STATUS_LABELS[status]}. לשינוי השלב`}
      accessibilityState={{ busy: !!busy }}
      disabled={busy}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, { backgroundColor: tone.bg }, pressed && { opacity: 0.7 }]}>
      <Text variant="caption" color={tone.fg} numberOfLines={1} style={{ fontFamily: fonts.bodyMedium }}>
        {LEAD_STATUS_LABELS[status]}
      </Text>
      {busy ? <ActivityIndicator size="small" color={tone.fg} style={{ transform: [{ scale: 0.6 }] }} /> : <Feather name="chevron-down" size={13} color={tone.fg} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  main: { flex: 1, gap: 4 },
  name: { fontFamily: fonts.displayMedium, fontSize: 18, lineHeight: 24, color: colors.ink },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  facts: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  balance: { fontFamily: fonts.bodyMedium, marginStart: 'auto' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: hairline,
    borderColor: 'rgba(60, 30, 20, 0.06)',
  },
});
