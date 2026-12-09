import { useState } from 'react';
import { View } from 'react-native';

import type { ContractDTO, Signature } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { useApiQuery } from '@/lib/query';
import { colors, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { CheckRow } from './CheckRow';
import { SignaturePad, SignatureView } from './SignaturePad';

/** Sign as the vendor (or use the saved signature) and send for the client's signature. */
export function SendSheet({
  contract: c,
  visible,
  onClose,
  onSent,
}: {
  contract: ContractDTO;
  visible: boolean;
  onClose: () => void;
  onSent: (res: { contract: ContractDTO; postedToChat: boolean }) => void;
}) {
  const saved = useApiQuery<{ signature: Signature | null }>(['vendor-signature'], visible ? '/api/vendors/me/signature' : null);
  const [redraw, setRedraw] = useState(false);
  const [sig, setSig] = useState<Signature | null>(null);
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const savedSig = saved.data?.signature ?? null;
  const useSaved = Boolean(savedSig) && !redraw;

  async function send() {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ contract: ContractDTO; postedToChat: boolean }>(`/api/vendors/me/contracts/${c.id}/send`, {
        method: 'POST',
        json: useSaved ? {} : { vendorSignature: sig, saveSignature: save },
      });
      onSent(res);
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
      eyebrow="שליחה לחתימה"
      title={c.clientName}
      footer={<Button label="חתימה ושליחה" icon="send" loading={busy} disabled={!useSaved && !sig} onPress={() => void send()} testID="send-contract" />}>
      <View style={{ gap: space.md }}>
        <Text variant="bodySmall" color={colors.inkSoft}>
          {c.weddingId
            ? 'החוזה יופיע לזוג בצ׳אט איתכם וברשימת המסמכים שלהם. תקבלו גם קישור לשליחה בוואטסאפ.'
            : 'תקבלו קישור אישי לחתימה, לשליחה ללקוח בוואטסאפ, SMS או מייל.'}
        </Text>
        <Text variant="label">החתימה שלכם</Text>
        {useSaved && savedSig ? (
          <View style={{ gap: space.sm }}>
            <View style={{ padding: space.sm, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center' }}>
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
        {error ? (
          <Text variant="bodySmall" color={colors.danger}>
            {error}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}
