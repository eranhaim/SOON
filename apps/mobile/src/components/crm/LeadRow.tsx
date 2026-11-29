import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { LEAD_STATUS_LABELS, regionLabel, type LeadListItem } from '@soon/shared';

import { attentionFor, eventDateLine, type Attention, type AttentionKind } from '@/lib/crm';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { Text } from '../Text';
import { QuickContact } from './ContactActions';

/** Text colour per reason: wine for people waiting, red for overdue, brass for dates coming up. */
export const ATTENTION_COLOR: Record<AttentionKind, string> = {
  reply: colors.accent,
  reminder: colors.danger,
  payment: colors.danger,
  event: '#7A5A22',
  new: colors.accent,
  scheduled: colors.inkSoft,
};

export function attentionColor(a: Attention) {
  if (a.kind === 'payment' && !a.urgent) return '#7A5A22';
  return ATTENTION_COLOR[a.kind];
}

/** One client in the list: who, why to act now, when the event is, and one-tap contact. */
export function LeadRow({ lead: l, showStage, last }: { lead: LeadListItem; showStage?: boolean; last?: boolean }) {
  const attention = attentionFor(l);
  const place = l.location ?? (l.region ? regionLabel(l.region) : null);
  const facts = [eventDateLine(l.eventDate), place, l.guestCount ? `${l.guestCount} מוזמנים` : null].filter(Boolean).join('  ·  ');
  return (
    <View style={[styles.row, last && { borderBottomWidth: 0 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${l.clientName}, ${LEAD_STATUS_LABELS[l.status]}${attention ? `, ${attention.label}` : ''}`}
        onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: l.id } })}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.6 }]}>
        <View style={styles.nameLine}>
          <Text numberOfLines={1} style={styles.name}>
            {l.clientName}
          </Text>
          {showStage ? (
            <Text variant="caption" color={colors.inkSoft} style={styles.stage}>
              {LEAD_STATUS_LABELS[l.status]}
            </Text>
          ) : null}
        </View>
        {attention ? (
          <View style={styles.reason}>
            <View style={[styles.dot, { backgroundColor: attentionColor(attention) }]} />
            <Text variant="bodySmall" numberOfLines={1} color={attentionColor(attention)} style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
              {attention.label}
            </Text>
          </View>
        ) : null}
        <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
          {facts}
        </Text>
      </Pressable>
      <QuickContact phone={l.phone} conversationId={l.conversationId} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md - 2,
    paddingHorizontal: space.md,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
  main: { flex: 1, gap: 3 },
  nameLine: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  name: { flexShrink: 1, fontFamily: fonts.displayMedium, fontSize: 18, lineHeight: 24, color: colors.ink },
  stage: { fontFamily: fonts.bodyMedium },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
