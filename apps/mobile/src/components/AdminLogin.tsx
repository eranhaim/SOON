import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ADMIN_LOGIN_EMAIL } from '@soon/shared';

import { authClient } from '@/lib/auth-client';
import { queryClient } from '@/lib/query';
import { colors, hairline, radius, shadow, space } from '@/theme/tokens';

import { Button } from './Button';
import { Logo } from './Logo';
import { Text } from './Text';
import { TextField } from './TextField';

const WRONG = 'הסיסמה שגויה';
const TOO_MANY = 'יותר מדי ניסיונות. נסו שוב בעוד דקה.';

type Props = {
  /** Someone is signed in, but not as an admin (a couple or a vendor): their app home. */
  backTo?: Href;
  /** Called after a successful sign-in, to reload the session. */
  onSignedIn: () => unknown;
};

/**
 * /admin when the visitor is not an admin: one password field for the built-in admin
 * account (ADMIN_LOGIN_EMAIL, password from the server's ADMIN_PASSWORD).
 * A successful sign-in replaces any couple / vendor session on this device.
 */
export function AdminLogin({ backTo, onSignedIn }: Props) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit() {
    if (!password || busy) return;
    setError(undefined);
    setBusy(true);
    const { error: err } = await authClient.signIn.email({ email: ADMIN_LOGIN_EMAIL, password });
    if (err) {
      setBusy(false);
      setError(err.status === 429 ? TOO_MANY : WRONG);
      return;
    }
    setPassword('');
    // Drop data cached for a previous (couple / vendor) session.
    queryClient.clear();
    await onSignedIn();
    setBusy(false);
  }

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <SafeAreaView edges={['top', 'bottom']} style={styles.safe}>
            <View style={styles.card}>
              <View style={styles.head}>
                <Logo size={30} />
                <View style={styles.rule} />
                <Text variant="h2" align="center">
                  כניסת מנהל
                </Text>
              </View>
              <TextField
                label="סיסמה"
                ltr
                value={password}
                onChangeText={(v) => {
                  setPassword(v);
                  if (error) setError(undefined);
                }}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="current-password"
                autoFocus={Platform.OS === 'web'}
                error={error}
                onSubmitEditing={submit}
                returnKeyType="go"
              />
              <Button label="כניסה" loading={busy} disabled={!password} onPress={submit} />
              {backTo ? (
                <Button variant="ghost" size="sm" label="חזרה לאפליקציה" onPress={() => router.replace(backTo)} />
              ) : null}
            </View>
          </SafeAreaView>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1 },
  safe: { flex: 1, justifyContent: 'center', padding: space.lg },
  card: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    gap: space.md,
    padding: space.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
    ...shadow.md,
  },
  head: { alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  rule: { width: 36, height: 1, backgroundColor: colors.goldLight, marginVertical: space.xs },
});
