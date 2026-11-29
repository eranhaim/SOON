import Feather from '@expo/vector-icons/Feather';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { notify } from '@/lib/confirm';
import { openWhatsApp } from '@/lib/whatsapp';
import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { PressableScale } from '../motion';
import { Text } from '../Text';

type Target = { phone: string | null; conversationId: string | null };

export function callClient(phone: string) {
  void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
}

export async function whatsappClient(phone: string) {
  if (!(await openWhatsApp(phone))) notify('מספר לא תקין', 'לא הצלחנו לפתוח את וואטסאפ עם המספר הזה.');
}

export function openChat(conversationId: string) {
  router.push({ pathname: '/messages/[id]', params: { id: conversationId } });
}

/** Round icon buttons for a list row: WhatsApp, call, chat in the app. Only what is possible is shown. */
export function QuickContact({ phone, conversationId }: Target) {
  if (!phone && !conversationId) return null;
  return (
    <View style={styles.quick}>
      {conversationId ? (
        <RoundAction label="הודעה באפליקציה" onPress={() => openChat(conversationId)}>
          <Feather name="message-circle" size={16} color={colors.accent} />
        </RoundAction>
      ) : null}
      {phone ? (
        <RoundAction label="וואטסאפ" onPress={() => void whatsappClient(phone)}>
          <FontAwesome name="whatsapp" size={17} color={colors.success} />
        </RoundAction>
      ) : null}
      {phone ? (
        <RoundAction label="חיוג" onPress={() => callClient(phone)}>
          <Feather name="phone" size={15} color={colors.ink} />
        </RoundAction>
      ) : null}
    </View>
  );
}

function RoundAction({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} hitSlop={4} scaleTo={0.9} onPress={onPress} style={styles.round}>
      {children}
    </PressableScale>
  );
}

/** Labelled action for the client screen's action bar. */
export function ActionTile({
  label,
  icon,
  onPress,
  disabled,
  hint,
}: {
  label: string;
  icon: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  /** Why it is disabled (read by screen readers). */
  hint?: string;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      scaleTo={0.95}
      onPress={onPress}
      style={[styles.tile, disabled && { opacity: 0.38 }]}>
      {icon}
      <Text variant="caption" align="center" style={{ fontFamily: fonts.bodyMedium }}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  quick: { flexDirection: 'row', gap: space.xs },
  round: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  tile: {
    flex: 1,
    minWidth: 64,
    alignItems: 'center',
    gap: 6,
    paddingVertical: space.sm + 2,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
});
