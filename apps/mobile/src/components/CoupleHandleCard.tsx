import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Platform, Share, StyleSheet, View } from 'react-native';

import { HANDLE_RULES_HE, isValidHandle, normalizeHandle, type WeddingDTO } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { keys } from '@/lib/query';
import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { TextField } from './TextField';

async function shareHandle(handle: string) {
  const text = `שם המשתמש שלנו ב־SOON: ${handle}`;
  if (Platform.OS !== 'web') {
    await Share.share({ message: text });
    return;
  }
  try {
    await navigator.clipboard.writeText(handle);
    notify('שם המשתמש הועתק', handle);
  } catch {
    notify('העתיקו את שם המשתמש', handle);
  }
}

/**
 * The couple's public username. They give it to a vendor (by phone, at a fair, on WhatsApp)
 * and the vendor finds exactly them in SOON. Vendors see names, date and region only.
 */
export function CoupleHandleCard({ wedding: w }: { wedding: WeddingDTO }) {
  const [editing, setEditing] = useState(false);
  if (!w.handle) return null;
  return (
    <View style={styles.card}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" color={colors.inkSoft}>
          שם המשתמש שלכם לספקים
        </Text>
        <Text style={styles.handle} selectable>
          {w.handle}
        </Text>
        <Text variant="caption" color={colors.inkMuted}>
          ספק שמקבל אותו יכול למצוא אתכם ולשלוח לכם הודעה. הוא יראה רק שמות, תאריך ואזור.
        </Text>
      </View>
      <View style={styles.actions}>
        <Button label={Platform.OS === 'web' ? 'העתקה' : 'שיתוף'} icon={Platform.OS === 'web' ? 'copy' : 'share'} size="sm" variant="soft" onPress={() => void shareHandle(w.handle!)} />
        <Button label="שינוי" size="sm" variant="ghost" onPress={() => setEditing(true)} />
      </View>
      <HandleSheet current={w.handle} visible={editing} onClose={() => setEditing(false)} />
    </View>
  );
}

function HandleSheet({ current, visible, onClose }: { current: string; visible: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(current);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const value = normalizeHandle(text);
  const valid = isValidHandle(value);

  async function save() {
    setError(undefined);
    setBusy(true);
    try {
      const wedding = await api<WeddingDTO>('/api/weddings/me', { method: 'PATCH', json: { handle: value } });
      qc.setQueryData(keys.wedding, { wedding });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="שינוי שם המשתמש"
      footer={<Button label="שמירה" style={{ flex: 1 }} loading={busy} disabled={!valid || value === current} onPress={() => void save()} />}>
      <TextField
        label="שם משתמש"
        ltr
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={30}
        value={text}
        onChangeText={(t) => {
          setText(t);
          setError(undefined);
        }}
        error={error ?? (text && !valid ? HANDLE_RULES_HE : undefined)}
      />
      <Text variant="caption" color={colors.inkMuted}>
        אחרי השינוי, ספקים ימצאו אתכם רק לפי השם החדש. ספקים שכבר בקשר איתכם לא יושפעו.
      </Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
    padding: space.md + 4,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  handle: { fontFamily: fonts.bodyMedium, fontSize: 19, lineHeight: 26, color: colors.accent, writingDirection: 'ltr' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
