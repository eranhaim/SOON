import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { publicText, type ContractDTO, type ContractSendResult, type Signature } from '@soon/shared';

import { api, ApiError, errorMessage } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { CheckRow } from './CheckRow';
import { DocumentView } from './DocumentView';
import { SignaturePad, SignatureView } from './SignaturePad';

/** Sign as the vendor (or use the saved signature) and send for the client's signature. */
export function SendSheet({
  contract: c,
  visible,
  onClose,
  onSent,
  allowBlanks: confirmed,
  preview,
}: {
  contract: ContractDTO;
  visible: boolean;
  onClose: () => void;
  onSent: (res: ContractSendResult) => void;
  /** The vendor already agreed to send with empty fields. */
  allowBlanks?: boolean;
  /** The text and values as they are now, for "how the client will see it". */
  preview: { body: string; values: Record<string, string> };
}) {
  const saved = useApiQuery<{ signature: Signature | null }>(['vendor-signature'], visible ? '/api/vendors/me/signature' : null);
  const [redraw, setRedraw] = useState(false);
  const [sig, setSig] = useState<Signature | null>(null);
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState<string[]>([]);
  const [showDoc, setShowDoc] = useState(false);
  const savedSig = saved.data?.signature ?? null;
  const useSaved = Boolean(savedSig) && !redraw;
  const clientName = preview.values['שם הלקוח']?.trim() || c.clientName;

  async function send(allowBlanks = Boolean(confirmed)) {
    setBusy(true);
    setError(undefined);
    setMissing([]);
    try {
      const res = await api<ContractSendResult>(`/api/vendors/me/contracts/${c.id}/send`, {
        method: 'POST',
        json: { ...(useSaved ? {} : { vendorSignature: sig, saveSignature: save }), allowBlanks },
      });
      onSent(res);
    } catch (e) {
      // Fields were emptied since the check: ask once more instead of failing.
      if (e instanceof ApiError && e.status === 400 && Array.isArray(e.data.missing) && e.data.missing.length) setMissing(e.data.missing);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      eyebrow="שליחה לחתימה"
      title={clientName || 'החוזה'}
      footer={
        missing.length ? (
          <View style={styles.row}>
            <Button label="לשלוח בכל זאת" icon="send" loading={busy} style={{ flex: 1 }} onPress={() => void send(true)} testID="send-anyway" />
            <Button label="חזרה למילוי" variant="outline" style={{ flex: 1 }} onPress={onClose} />
          </View>
        ) : (
          <Button label="חתימה ושליחה" icon="send" loading={busy} disabled={!useSaved && !sig} onPress={() => void send()} testID="send-contract" />
        )
      }>
      <View style={{ gap: space.md }}>
        <Text variant="bodySmall" color={colors.inkSoft}>
          {c.weddingId
            ? 'החוזה יופיע לזוג בצ׳אט איתכם וברשימת המסמכים שלהם. תקבלו גם קישור לשליחה בוואטסאפ.'
            : 'תקבלו קישור אישי לחתימה, לשליחה ללקוח בוואטסאפ, SMS או מייל.'}
        </Text>

        <Pressable onPress={() => setShowDoc(!showDoc)} accessibilityRole="button" accessibilityState={{ expanded: showDoc }} style={styles.toggle} testID="client-preview">
          <Feather name="eye" size={16} color={colors.accent} />
          <Text variant="bodySmall" color={colors.accent} style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
            כך הלקוח יראה את החוזה
          </Text>
          <Feather name={showDoc ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
        </Pressable>
        {showDoc ? <DocumentView body={publicText(preview.body, preview.values)} values={preview.values} compact lines /> : null}

        <Text variant="label">החתימה שלכם</Text>
        {useSaved && savedSig ? (
          <View style={{ gap: space.sm }}>
            <View style={styles.saved}>
              <SignatureView signature={savedSig} width={220} />
            </View>
            <Button label="חתימה אחרת" variant="ghost" size="sm" onPress={() => setRedraw(true)} />
          </View>
        ) : (
          <>
            <SignaturePad onChange={setSig} />
            <CheckRow checked={save} onChange={setSave}>
              לשמור את החתימה לחוזים הבאים
            </CheckRow>
          </>
        )}
        {missing.length ? (
          <View style={styles.warn} testID="send-missing">
            <Feather name="alert-circle" size={16} color="#7A5A22" />
            <Text variant="bodySmall" color="#7A5A22" style={{ flex: 1 }}>
              {`שים לב, חסר מידע בשדות הבאים: ${missing.join(', ')}. השדות יופיעו בחוזה כקו ריק למילוי. האם לשלוח בכל זאת?`}
            </Text>
          </View>
        ) : null}
        {error ? (
          <Text variant="bodySmall" color={colors.danger}>
            {error}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, paddingHorizontal: space.sm + 4, borderRadius: radius.sm, backgroundColor: colors.accentSoft },
  saved: { padding: space.sm, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center' },
  warn: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', padding: space.md, borderRadius: radius.sm, backgroundColor: '#FFF3CD' },
});
