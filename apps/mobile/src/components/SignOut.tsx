import Feather from '@expo/vector-icons/Feather';
import { StyleSheet } from 'react-native';

import { confirm } from '@/lib/confirm';
import { signOutToStart } from '@/lib/demo';
import { colors, hairline, radius } from '@/theme/tokens';

import { PressableScale } from './motion';
import { Text } from './Text';

/** Asks once, then signs out and opens the start screen. */
export async function confirmSignOut() {
  if (await confirm('התנתקות', 'לצאת מהחשבון במכשיר הזה?', 'התנתקות')) await signOutToStart();
}

/** The sign-out icon of every app bar (couple, vendor, admin). `label` adds the word (wide screens). */
export function SignOutButton({ label = false }: { label?: boolean }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel="התנתקות"
      scaleTo={0.92}
      hitSlop={6}
      onPress={confirmSignOut}
      style={[styles.button, label && styles.withLabel]}>
      <Feather name="log-out" size={17} color={colors.inkSoft} />
      {label ? (
        <Text variant="label" color={colors.inkSoft}>
          התנתקות
        </Text>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: 40,
    height: 40,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  withLabel: { paddingHorizontal: 12 },
});
