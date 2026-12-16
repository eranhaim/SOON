import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { isValidIsraeliId, type PublicContractDTO, type Signature } from '@soon/shared';

import { Button } from '@/components/Button';
import { CheckRow } from '@/components/contracts/CheckRow';
import { DocumentView } from '@/components/contracts/DocumentView';
import { SignaturePad } from '@/components/contracts/SignaturePad';
import { ContractStatusPill } from '@/components/contracts/StatusPill';
import { Logo } from '@/components/Logo';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, ApiError, errorMessage } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { formatDateTime } from '@/lib/dates';
import { keys, useApiQuery } from '@/lib/query';
import { useSessionUser } from '@/lib/session';
import { colors, fonts, radius, space } from '@/theme/tokens';
import { useQueryClient } from '@tanstack/react-query';

/**
 * The client's signing page, by link (WhatsApp / the chat card). Works without an account:
 * read, fill ID and address if the contract asks, draw a signature, confirm, sign.
 */
export default function SignContract() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const q = useApiQuery<PublicContractDTO>(['sign', token], `/api/contracts/${token}`);
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sig, setSig] = useState<Signature | null>(null);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const c = q.data;
  const session = useSessionUser();

  // The first load fills the name: the signed-in partner's own name, else the name on the contract.
  const [filled, setFilled] = useState(false);
  if (c && !session.isPending && !filled) {
    setFilled(true);
    if (!name) setName(session.role === 'couple' && session.user?.name ? session.user.name : c.clientName);
  }

  if (q.isError) {
    return (
      <Screen title="החוזה לא נמצא">
        <Text color={colors.inkSoft}>
          {q.error instanceof ApiError && q.error.status === 404 ? 'הקישור לא פעיל. ייתכן שנותן השירות עדכן את החוזה ושלח קישור חדש.' : 'לא הצלחנו לטעון. נסו שוב.'}
        </Text>
      </Screen>
    );
  }
  if (q.isPending || !c) return <Loading />;

  const idField = c.signerFields.find((f) => f.label === 'ת.ז. הלקוח');
  const idValue = idField ? (fields[idField.label] ?? '') : '';
  const idBad = Boolean(idField && idValue.length >= 5 && !isValidIsraeliId(idValue));
  const missing = c.signerFields.some((f) => !(fields[f.label] ?? '').trim());
  const ready = name.trim().length > 1 && !missing && !idBad && sig && agree;
  const printUrl = `${API_URL}/api/contracts/${token}/print`;

  async function sign() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/contracts/${token}/sign`, { method: 'POST', json: { name: name.trim(), fields, signature: sig, agree: true } });
      await Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: keys.coupleContracts }), qc.invalidateQueries({ queryKey: keys.conversations })]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const openPrint = () => (Platform.OS === 'web' ? window.open(printUrl, '_blank') : void Linking.openURL(printUrl));
  const signedNow = c.status === 'signed' && c.signer;

  return (
    <Screen maxWidth={760}>
      <View style={styles.top}>
        {c.vendor.logoUrl ? <Image source={c.vendor.logoUrl} style={styles.logo} contentFit="cover" /> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="eyebrow" color={colors.gold}>
            {c.vendor.businessName}
          </Text>
          <Text variant="h2">{c.title}</Text>
        </View>
        <ContractStatusPill status={c.status} />
      </View>

      {signedNow ? (
        <View style={[styles.box, { backgroundColor: colors.successSoft }]} testID="signed-banner">
          <Feather name="check-circle" size={22} color={colors.success} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="h3" color={colors.success}>
              החוזה נחתם
            </Text>
            <Text variant="bodySmall">{`${c.signer!.name} · ${formatDateTime(c.signer!.signedAt)}`}</Text>
            <Text variant="caption" color={colors.inkSoft}>
              עותק חתום נשמר אצל נותן השירות. אפשר להוריד אותו כ-PDF.
            </Text>
          </View>
        </View>
      ) : null}
      {c.status === 'cancelled' ? (
        <View style={[styles.box, { backgroundColor: colors.dangerSoft }]}>
          <Text variant="bodySmall" color={colors.danger}>
            נותן השירות ביטל את החוזה. לשאלות פנו אליו ישירות.
          </Text>
        </View>
      ) : null}
      {c.isVendor && c.status === 'sent' ? (
        <View style={[styles.box, { backgroundColor: colors.goldSoft }]}>
          <Text variant="bodySmall">זה העמוד שהלקוח רואה. החתימה פתוחה רק לו.</Text>
        </View>
      ) : null}

      <DocumentView
        body={c.body}
        values={fields}
        lines
        signatures={{ vendor: c.vendorSignature, vendorName: c.vendor.businessName, client: c.signer?.signature ?? sig, clientName: c.signer?.name ?? (name || undefined) }}
      />

      {c.status === 'sent' && !c.isVendor ? (
        <View style={styles.form} testID="sign-form">
          <Text variant="h3">חתימה על החוזה</Text>
          <TextField label="שם מלא" value={name} onChangeText={setName} autoComplete="name" testID="signer-name" />
          {c.signerFields.map((f) => (
            <TextField
              key={f.label}
              label={f.label}
              value={fields[f.label] ?? ''}
              onChangeText={(v) => setFields((s) => ({ ...s, [f.label]: v }))}
              placeholder={f.placeholder}
              ltr={f.ltr}
              keyboardType={f.label === 'ת.ז. הלקוח' ? 'number-pad' : 'default'}
              error={f.label === 'ת.ז. הלקוח' && idBad ? 'מספר תעודת הזהות לא תקין' : undefined}
              testID={`signer-field-${f.label === 'ת.ז. הלקוח' ? 'id' : 'address'}`}
            />
          ))}
          <SignaturePad onChange={setSig} />
          <CheckRow checked={agree} onChange={setAgree} testID="agree">
            קראתי את ההסכם ואני מסכים/ה לתנאיו. ידוע לי שחתימתי כאן מחייבת כחתימה בכתב ידי.
          </CheckRow>
          {error ? (
            <Text variant="bodySmall" color={colors.danger}>
              {error}
            </Text>
          ) : null}
          <Button label="חתימה על החוזה" icon="edit-3" loading={busy} disabled={!ready} onPress={() => void sign()} testID="sign-submit" />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
        <Button label="הורדה / הדפסה (PDF)" icon="download" variant="outline" size="sm" style={{ flex: 1 }} onPress={openPrint} />
        {c.vendor.phone ? (
          <Button label="שאלה לנותן השירות" icon="phone" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => void Linking.openURL(`tel:${c.vendor.phone}`)} />
        ) : null}
      </View>
      <View style={styles.foot}>
        <Logo variant="symbol" size={18} />
        <Text variant="caption" color={colors.inkMuted} style={{ fontFamily: fonts.bodyMedium }}>
          נשלח באמצעות SOON
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  logo: { width: 48, height: 48, borderRadius: 24 },
  box: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  form: { gap: space.md, padding: space.md + 4, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.md },
});
