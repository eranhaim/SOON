/**
 * Shown instead of the app when an admin blocked the account (SOON-006): it says so plainly,
 * with the reason, instead of a generic "check your internet connection" error.
 * The server answers every request of a blocked account with 403 { code: 'account_suspended' }.
 */
import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiError } from '@/lib/api';
import { signOutToStart } from '@/lib/demo';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { Screen } from './Screen';
import { Text } from './Text';

/** The ban on the session user, or null. The session carries bannedAt and bannedReason. */
export function accountSuspension(user: unknown): { reason: string | null } | null {
  const u = user as { bannedAt?: string | Date | null; bannedReason?: string | null } | null | undefined;
  return u?.bannedAt ? { reason: u.bannedReason?.trim() || null } : null;
}

/** True for the API's answer to a blocked account. */
export const isSuspendedError = (err: unknown) => err instanceof ApiError && err.status === 403 && err.data.code === 'account_suspended';

export function SuspendedScreen({ reason }: { reason: string | null }) {
  const [busy, setBusy] = useState(false);
  return (
    <Screen maxWidth={560}>
      <View style={styles.icon}>
        <Feather name="slash" size={26} color={colors.danger} />
      </View>
      <Text variant="h1">החשבון הושעה</Text>
      <Text color={colors.inkSoft}>
        צוות SOON השעה את החשבון, ולכן אי אפשר להשתמש בו כרגע. בזמן ההשעיה העמוד והפרטים שלכם לא מוצגים לאחרים.
      </Text>
      {reason ? (
        <View style={styles.reason}>
          <Text variant="caption" color={colors.inkMuted}>
            הסיבה
          </Text>
          <Text style={{ fontFamily: fonts.bodyMedium }}>{reason}</Text>
        </View>
      ) : null}
      <Text variant="bodySmall" color={colors.inkSoft}>
        חושבים שזו טעות? צרו קשר עם צוות SOON ונבדוק את זה שוב.
      </Text>
      <Button
        variant="outline"
        icon="log-out"
        label="התנתקות"
        loading={busy}
        onPress={async () => {
          setBusy(true);
          await signOutToStart();
          setBusy(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.dangerSoft,
    marginTop: space.xl,
  },
  reason: { gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite },
});
