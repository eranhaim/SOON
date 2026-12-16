import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { renumberDocument, sanitizeDocument, type AiEditProposal } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { Chip, ChipGroup } from '../ui';
import { RichText } from './DocumentView';

const IDEAS = ['שנו את המקדמה ל-30%', 'הוסיפו סעיף על שעות נוספות: 500 ₪ לשעה', 'קצרו את סעיף הביטול', 'הוסיפו סעיף זכויות צילום'];

/** A changed piece as the vendor reads it: no heading marks, fields as values or names. */
const plain = (t: string) => sanitizeDocument(t).replace(/^#+\s*/gm, '');

/**
 * "Tell the AI what to change": the vendor writes in plain words, the AI returns exact edits,
 * and the vendor sees every change before accepting it. Nothing changes without "accept".
 */
export function AiEditSheet({
  body,
  values,
  visible,
  onClose,
  onAccept,
}: {
  body: string;
  /** The contract's field values, to show changes as the client will read them. */
  values?: Record<string, string>;
  visible: boolean;
  onClose: () => void;
  onAccept: (body: string) => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [proposal, setProposal] = useState<AiEditProposal | null>(null);

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      setProposal(await api<AiEditProposal>('/api/vendors/me/contracts/ai/edit', { method: 'POST', json: { body, instruction } }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    setProposal(null);
    setError(undefined);
    onClose();
  }

  const changed = proposal && proposal.changes.length > 0;
  return (
    <Sheet
      visible={visible}
      onClose={close}
      eyebrow="עריכה עם AI"
      title={proposal ? 'השינויים שהוצעו' : 'מה לשנות במסמך?'}
      footer={
        proposal ? (
          <View style={styles.row}>
            {changed ? (
              <Button
                label="אישור השינויים"
                icon="check"
                style={{ flex: 1 }}
                onPress={() => {
                  onAccept(renumberDocument(sanitizeDocument(proposal.body)));
                  setInstruction('');
                  close();
                }}
              />
            ) : null}
            <Button label="בקשה אחרת" variant="outline" style={{ flex: 1 }} onPress={() => setProposal(null)} />
          </View>
        ) : (
          <Button label="הצגת השינויים" icon="zap" loading={busy} disabled={instruction.trim().length < 2} onPress={() => void run()} />
        )
      }>
      {proposal ? (
        <View style={{ gap: space.md }} testID="ai-proposal">
          <Text variant="body">{proposal.summary}</Text>
          {proposal.changes.map((c, i) => (
            <View key={i} style={styles.change}>
              {c.note ? (
                <Text variant="caption" color={colors.gold} style={{ fontFamily: fonts.bodyMedium }}>
                  {c.note}
                </Text>
              ) : null}
              {c.before ? (
                <Text variant="bodySmall" style={styles.before}>
                  <RichText text={plain(c.before)} values={values} />
                </Text>
              ) : null}
              <Text variant="bodySmall" style={styles.after}>
                {c.after ? <RichText text={plain(c.after)} values={values} /> : '(נמחק)'}
              </Text>
            </View>
          ))}
          {proposal.failed > 0 ? (
            <Text variant="bodySmall" color={colors.danger}>
              {`${proposal.failed} שינויים לא נמצאו בטקסט. בדקו את המסמך אחרי האישור.`}
            </Text>
          ) : null}
          {proposal.questions.length ? (
            <View style={styles.questions}>
              <Text variant="label">כדי לדייק, ה-AI שואל:</Text>
              {proposal.questions.map((q, i) => (
                <Text key={i} variant="bodySmall">{`• ${q}`}</Text>
              ))}
              <Text variant="caption" color={colors.inkSoft}>
                ענו ב״בקשה אחרת״ עם הפרטים.
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={{ gap: space.md }}>
          <Text variant="bodySmall" color={colors.inkSoft}>
            כתבו במילים פשוטות, למשל: ״שנו את הת.ז. ל-123456789, המקדמה 2,000 ₪ ותאריך האירוע 12.6.2027״. תראו כל שינוי לפני שהוא נכנס.
          </Text>
          <TextField
            label="הבקשה שלכם"
            value={instruction}
            onChangeText={setInstruction}
            multiline
            numberOfLines={4}
            style={{ minHeight: 100, textAlignVertical: 'top' }}
            placeholder="מה לשנות?"
            testID="ai-instruction"
          />
          <ChipGroup>
            {IDEAS.map((idea) => (
              <Chip key={idea} label={idea} onPress={() => setInstruction(idea)} />
            ))}
          </ChipGroup>
          {error ? (
            <View style={styles.error}>
              <Feather name="alert-circle" size={16} color={colors.danger} />
              <Text variant="bodySmall" color={colors.danger} style={{ flex: 1 }}>
                {error}
              </Text>
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  change: { gap: 4, padding: space.sm + 2, borderRadius: radius.sm, backgroundColor: colors.offWhite },
  before: { color: colors.danger, textDecorationLine: 'line-through' },
  after: { color: colors.success, fontFamily: fonts.bodyMedium },
  questions: { gap: 4, padding: space.md, borderRadius: radius.sm, backgroundColor: colors.goldSoft },
  error: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
});
