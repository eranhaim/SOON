import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { regionLabel, type CoupleSearchItem } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { eventDateLine } from '@/lib/crm';
import { keys } from '@/lib/query';
import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';

/**
 * "Find a couple": the vendor types the exact username (or couple number) a couple shared.
 * One exact match or nothing — no browsing. Shows names, date and region only.
 */
export function FindCoupleSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<CoupleSearchItem | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  function close() {
    setText('');
    setFound(null);
    setError(undefined);
    onClose();
  }

  async function lookup() {
    setError(undefined);
    setFound(null);
    setBusy(true);
    try {
      setFound(await api<CoupleSearchItem>(`/api/couples/lookup?q=${encodeURIComponent(text.trim())}`));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={close} title="מציאת זוג">
      <Text variant="bodySmall" color={colors.inkSoft}>
        כל זוג ב־SOON מקבל שם משתמש, ורואה אותו בפרופיל שלו. בקשו מהזוג את שם המשתמש והזינו אותו כאן.
      </Text>
      <TextField
        label="שם המשתמש של הזוג"
        ltr
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="dana-yoav-4821"
        value={text}
        onChangeText={(t) => {
          setText(t);
          if (found) setFound(null);
        }}
        onSubmitEditing={() => text.trim() && void lookup()}
        returnKeyType="search"
        error={error}
      />
      {!found ? <Button label="חיפוש" icon="search" loading={busy} disabled={!text.trim()} onPress={() => void lookup()} /> : null}
      {found ? <CoupleCard couple={found} onDone={close} /> : null}
    </Sheet>
  );
}

function CoupleCard({ couple: c, onDone }: { couple: CoupleSearchItem; onDone: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function addOnly() {
    setBusy(true);
    setError(undefined);
    try {
      const { leadId } = await api<{ leadId: string }>('/api/leads/from-wedding', { method: 'POST', json: { weddingId: c.weddingId } });
      await Promise.all([qc.invalidateQueries({ queryKey: keys.leads }), qc.invalidateQueries({ queryKey: keys.dashboard })]);
      onDone();
      router.push({ pathname: '/vendor/lead/[id]', params: { id: leadId } });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={{ gap: 2 }}>
        <Text style={styles.names}>{c.names}</Text>
        <Text variant="bodySmall" color={colors.inkSoft}>
          {[eventDateLine(c.weddingDate), c.region ? regionLabel(c.region) : null].filter(Boolean).join('  ·  ')}
        </Text>
        {c.leadId ? (
          <Text variant="caption" color={colors.success} style={{ fontFamily: fonts.bodyMedium }}>
            כבר ברשימת הלקוחות שלך
          </Text>
        ) : null}
      </View>

      {c.conversationId || c.leadId ? (
        <View style={styles.actions}>
          {c.conversationId ? (
            <Button
              label="לשיחה"
              icon="message-circle"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => {
                onDone();
                router.push({ pathname: '/messages/[id]', params: { id: c.conversationId! } });
              }}
            />
          ) : null}
          {c.leadId ? (
            <Button
              label="לכרטיס הלקוח"
              variant="outline"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => {
                onDone();
                router.push({ pathname: '/vendor/lead/[id]', params: { id: c.leadId! } });
              }}
            />
          ) : null}
        </View>
      ) : null}

      {!c.conversationId ? (
        <>
          <FirstMessage weddingId={c.weddingId} onSent={onDone} />
          {!c.leadId ? <Button label="הוספה ללקוחות בלי הודעה" variant="ghost" size="sm" loading={busy} onPress={() => void addOnly()} /> : null}
        </>
      ) : null}
      {error ? (
        <Text variant="caption" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The vendor's first message to a registered couple. Opens the thread and the client card;
 * the couple's phone is shared only after they answer.
 */
export function FirstMessage({ weddingId, onSent }: { weddingId: string; onSent?: () => void }) {
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send() {
    setBusy(true);
    setError(undefined);
    try {
      const { conversationId } = await api<{ conversationId: string }>('/api/couples/contact', {
        method: 'POST',
        json: { weddingId, message: body.trim() },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.leads }),
        qc.invalidateQueries({ queryKey: keys.dashboard }),
        qc.invalidateQueries({ queryKey: keys.conversations }),
      ]);
      setBody('');
      onSent?.();
      router.push({ pathname: '/messages/[id]', params: { id: conversationId } });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: space.sm }}>
      <TextField
        label="הודעה ראשונה לזוג"
        multiline
        value={body}
        onChangeText={setBody}
        placeholder="מי אתם, ולמה פניתם אליהם"
        style={{ minHeight: 96, textAlignVertical: 'top' }}
        maxLength={2000}
        error={error}
      />
      <Button label="שליחת הודעה" icon="send" loading={busy} disabled={!body.trim()} onPress={() => void send()} />
      <Text variant="caption" color={colors.inkMuted}>
        הזוג יראה את ההודעה בהודעות שלו ב־SOON. הטלפון שלהם יוצג לך רק אחרי שיענו.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  names: { fontFamily: fonts.displayMedium, fontSize: 22, lineHeight: 30, color: colors.ink },
  actions: { flexDirection: 'row', gap: space.sm },
});
