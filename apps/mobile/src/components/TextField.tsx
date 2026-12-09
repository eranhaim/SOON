import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { atEnd, colors, fonts, hairline, padAtEnd, radius, space, textStart } from '@/theme/tokens';

import { Text } from './Text';

type Props = TextInputProps & {
  label: string;
  error?: string;
  /** For left-to-right content such as emails, phone numbers and codes. */
  ltr?: boolean;
};

const EYE_SIZE = 44;

/**
 * Soft filled input with a floating-style label above and an accent focus ring.
 * Password fields (secureTextEntry) get an eye button to show / hide the password.
 */
export function TextField({ label, error, ltr, style, onFocus, onBlur, secureTextEntry, ...rest }: Props) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  return (
    <View style={styles.wrap}>
      <Text variant="caption" color={focused ? colors.accent : colors.inkSoft} style={styles.label}>
        {label}
      </Text>
      <View style={styles.field}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.inkMuted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            { textAlign: ltr ? 'left' : textStart, writingDirection: ltr ? 'ltr' : 'rtl' },
            focused && styles.inputFocused,
            error ? styles.inputError : null,
            // Remove the browser focus outline; the border shows focus instead.
            { outlineStyle: 'none' } as object,
            secureTextEntry ? padAtEnd(EYE_SIZE) : null,
            style,
          ]}
          secureTextEntry={secureTextEntry && !revealed}
          {...rest}
        />
        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'הסתרת הסיסמה' : 'הצגת הסיסמה'}
            hitSlop={4}
            onPress={() => setRevealed((r) => !r)}
            style={[styles.eye, atEnd(0)]}>
            <Feather name={revealed ? 'eye-off' : 'eye'} size={18} color={colors.inkSoft} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text variant="caption" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { fontFamily: fonts.bodyMedium, paddingHorizontal: 4 },
  field: { position: 'relative', justifyContent: 'center' },
  input: {
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    minHeight: 52,
    paddingVertical: 14,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
  },
  inputFocused: { borderColor: colors.accent, boxShadow: '0 0 0 3px rgba(110, 30, 58, 0.10)' },
  inputError: { borderColor: colors.danger },
  eye: { position: 'absolute', top: 0, bottom: 0, width: EYE_SIZE, alignItems: 'center', justifyContent: 'center' },
});
