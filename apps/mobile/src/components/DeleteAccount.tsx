/**
 * "Delete my account" (App Store 5.1.1(v), Google Play account deletion): a quiet button that
 * opens a sheet. The user types "מחיקה"; email + password accounts also enter the password.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { api, errorMessage } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { notify } from '@/lib/confirm';
import { queryClient } from '@/lib/query';
import { useLinkedAccounts } from '@/lib/social';
import { colors, space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { TextField } from './TextField';

const WORD = 'מחיקה';

export function DeleteAccountButton({ vendor = false }: { vendor?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button label="מחיקת החשבון" variant="ghost" size="sm" icon="trash-2" onPress={() => setOpen(true)} />
      {open ? <DeleteAccountSheet vendor={vendor} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DeleteAccountSheet({ vendor, onClose }: { vendor: boolean; onClose: () => void }) {
  const accounts = useLinkedAccounts();
  const hasPassword = accounts.data?.includes('credential') ?? true;
  const [word, setWord] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ field?: 'password' | 'word'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (word.trim() !== WORD) return setError({ field: 'word', text: `כתבו "${WORD}" כדי לאשר` });
    if (hasPassword && !password) return setError({ field: 'password', text: 'הזינו את הסיסמה' });
    setBusy(true);
    setError(null);
    try {
      await api('/api/me/delete-account', { method: 'POST', json: { confirm: WORD, ...(hasPassword ? { password } : {}) } });
      await authClient.signOut().catch(() => undefined);
      queryClient.clear();
      router.replace('/choose-role');
      notify('החשבון נמחק', 'כל הפרטים שלכם נמחקו מ-SOON.', 'success');
    } catch (e) {
      const text = errorMessage(e);
      setError({ field: /סיסמה/.test(text) ? 'password' : undefined, text });
      setBusy(false);
    }
  }

  const what = vendor
    ? 'העסק, העמוד, התמונות, הלקוחות, החוזים, המסמכים וההודעות יימחקו לצמיתות. כדאי להוריד קודם את המסמכים לרואה החשבון (״המסמכים שלי״ ← ייצוא).'
    : 'החתונה, רשימת המוזמנים, התקציב, המשימות וההודעות יימחקו לצמיתות. אם בן או בת הזוג מחוברים לאותה חתונה, החתונה נשארת אצלם.';

  return (
    <Sheet visible onClose={onClose} title="מחיקת החשבון" eyebrow="פעולה שאי אפשר לבטל">
      <View style={{ gap: space.md }}>
        <Text variant="body">{what}</Text>
        <TextField
          label={`כדי לאשר, כתבו "${WORD}"`}
          value={word}
          onChangeText={(t) => {
            setWord(t);
            if (error) setError(null);
          }}
          autoCapitalize="none"
          error={error?.field === 'word' ? error.text : undefined}
        />
        {hasPassword ? (
          <TextField
            label="הסיסמה שלכם"
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              if (error) setError(null);
            }}
            secureTextEntry
            autoComplete="current-password"
            ltr
            error={error?.field === 'password' ? error.text : undefined}
          />
        ) : null}
        {error && !error.field ? (
          <Text variant="bodySmall" color={colors.danger}>
            {error.text}
          </Text>
        ) : null}
        <Button
          label={busy ? 'מוחקים…' : 'למחוק את החשבון לצמיתות'}
          disabled={busy}
          style={{ backgroundColor: colors.danger }}
          onPress={() => void submit()}
        />
        <Button label="ביטול" variant="ghost" disabled={busy} onPress={onClose} />
      </View>
    </Sheet>
  );
}
