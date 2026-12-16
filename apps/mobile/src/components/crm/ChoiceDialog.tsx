import Feather from '@expo/vector-icons/Feather';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { colors, radius, shadow, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Text } from '../Text';
import type { IconName } from '../ui';

export type Choice = { label: string; onPress: () => void; variant?: 'primary' | 'outline' | 'ghost' };

/**
 * Same look as the app's confirm dialog (DialogHost), for the moments that need more than
 * yes / no: "issue a receipt / not now / don't ask again", "contract / calendar / not now".
 * Buttons are stacked, the main one first. Closing (backdrop, back button) = the last choice.
 */
export function ChoiceDialog({
  visible,
  icon = 'help-circle',
  title,
  message,
  choices,
  onClose,
}: {
  visible: boolean;
  icon?: IconName;
  title: string;
  message?: string;
  choices: Choice[];
  onClose: () => void;
}) {
  return (
    <Modal transparent visible={visible} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      {visible ? (
        <Animated.View entering={FadeIn.duration(160)} style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="סגירה" />
          <Animated.View entering={ZoomIn.springify().damping(18).stiffness(220)} style={styles.dialog} accessibilityRole="alert">
            <View style={styles.icon}>
              <Feather name={icon} size={22} color={colors.accent} />
            </View>
            <Text variant="h2" align="center" style={{ fontSize: 21 }}>
              {title}
            </Text>
            {message ? (
              <Text variant="body" color={colors.inkSoft} align="center">
                {message}
              </Text>
            ) : null}
            <View style={styles.actions}>
              {choices.map((c) => (
                <Button
                  key={c.label}
                  label={c.label}
                  variant={c.variant ?? 'primary'}
                  size={c.variant === 'ghost' ? 'sm' : 'md'}
                  onPress={c.onPress}
                />
              ))}
            </View>
          </Animated.View>
        </Animated.View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.lg, backgroundColor: 'rgba(36, 18, 15, 0.5)' },
  dialog: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    gap: space.md,
    paddingTop: space.xl,
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.background,
    ...shadow.lg,
  },
  icon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  actions: { alignSelf: 'stretch', gap: space.sm, marginTop: space.sm },
});
