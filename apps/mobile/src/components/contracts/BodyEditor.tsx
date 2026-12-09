import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { CONTRACT_FIELDS, fieldToken, SIGNER_FIELDS } from '@soon/shared';

import { colors, fonts, radius, space, textStart } from '@/theme/tokens';

import { Text } from '../Text';
import { Chip } from '../ui';

const CHIPS = [
  ...CONTRACT_FIELDS.map((f) => ({ label: f.label, signer: false })),
  ...SIGNER_FIELDS.map((f) => ({ label: f.label, signer: true })),
];

/**
 * The contract text as plain text, with buttons that insert {{fields}} at the cursor.
 * "# " starts a title, "## " a clause heading, a blank line a new paragraph.
 */
export function BodyEditor({ value, onChange, fields = true }: { value: string; onChange: (v: string) => void; fields?: boolean }) {
  const sel = useRef({ start: value.length, end: value.length });
  const [height, setHeight] = useState(420);

  function insert(label: string) {
    const token = fieldToken(label);
    const { start, end } = sel.current;
    const next = value.slice(0, start) + token + value.slice(end);
    sel.current = { start: start + token.length, end: start + token.length };
    onChange(next);
  }

  return (
    <View style={{ gap: space.sm }}>
      {fields ? (
        <View style={{ gap: 6 }}>
          <Text variant="caption" color={colors.inkSoft}>
            הוספת שדה במקום הסמן. שדות מתמלאים אוטומטית מכרטיס הלקוח; שדות בצבע יין ממלא הלקוח בחתימה.
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
            {CHIPS.map((c) => (
              <Chip key={c.label} label={c.signer ? `✍ ${c.label}` : `+ ${c.label}`} onPress={() => insert(c.label)} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      <TextInput
        value={value}
        onChangeText={onChange}
        multiline
        onSelectionChange={(e) => (sel.current = e.nativeEvent.selection)}
        onContentSizeChange={(e) => setHeight(Math.max(420, e.nativeEvent.contentSize.height + 24))}
        style={[styles.input, { height }]}
        textAlignVertical="top"
        placeholder={'# שם המסמך\n\n## 1. הסעיף הראשון\nהטקסט של הסעיף...'}
        placeholderTextColor={colors.inkMuted}
        accessibilityLabel="טקסט המסמך"
        testID="contract-body-input"
      />
      <Text variant="caption" color={colors.inkMuted}>
        {'״# ״ בתחילת שורה = כותרת המסמך · ״## ״ = כותרת סעיף · שורה ריקה = פסקה חדשה'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: fonts.body,
    fontSize: 14.5,
    lineHeight: 24,
    color: colors.ink,
    textAlign: textStart,
    writingDirection: 'rtl',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.md,
  },
});
