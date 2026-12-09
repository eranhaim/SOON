import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { openBlanks, type ContractDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { AiEditSheet } from '@/components/contracts/AiEditSheet';
import { BodyEditor } from '@/components/contracts/BodyEditor';
import { DocumentView } from '@/components/contracts/DocumentView';
import { SendSheet } from '@/components/contracts/SendSheet';
import { ContractStatusPill, LegalNote } from '@/components/contracts/StatusPill';
import { Loading, Screen } from '@/components/Screen';
import { Segmented } from '@/components/Segmented';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, errorMessage } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { confirm, notify } from '@/lib/confirm';
import { formatDateTime } from '@/lib/dates';
import { copyLink, shareLink, webUrl } from '@/lib/links';
import { keys, useApiQuery } from '@/lib/query';
import { useOwnVendor } from '@/lib/vendor-context';
import { colors, fonts, radius, space } from '@/theme/tokens';

/** One client contract: edit the draft (by hand or with AI), sign and send, follow until signed. */
export default function ContractScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApiQuery<ContractDTO>(keys.contract(id), `/api/vendors/me/contracts/${id}`);
  const qc = useQueryClient();
  const { vendor } = useOwnVendor();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [ai, setAi] = useState(false);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const c = q.data;
  // Each new server copy resets the editor.
  const [seen, setSeen] = useState(c);
  if (c !== seen) {
    setSeen(c);
    if (c) {
      setTitle(c.title);
      setBody(c.body);
    }
  }

  if (q.isPending || !c) return <Loading />;
  const draft = c.status === 'draft';
  const dirty = draft && (body !== c.body || title.trim() !== c.title);
  const blanks = openBlanks(body);
  const link = c.token ? webUrl(`/sign/${c.token}`) : null;

  const refresh = async (next?: ContractDTO) => {
    if (next) qc.setQueryData(keys.contract(id), next);
    await qc.invalidateQueries({ queryKey: keys.contracts });
  };

  async function run(key: string, fn: () => Promise<void>, fail = 'הפעולה נכשלה') {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      notify(fail, errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run('save', async () => {
      await refresh(await api<ContractDTO>(`/api/vendors/me/contracts/${id}`, { method: 'PUT', json: { title: title.trim() || c.title, body } }));
      notify('הטיוטה נשמרה', undefined, 'success');
    }, 'הטיוטה לא נשמרה');

  async function openSend() {
    if (blanks.length) {
      notify('יש שדות ריקים', `מלאו קודם: ${blanks.join(', ')}`, 'error');
      setMode('edit');
      return;
    }
    if (dirty) {
      try {
        await refresh(await api<ContractDTO>(`/api/vendors/me/contracts/${id}`, { method: 'PUT', json: { title: title.trim() || c?.title || 'חוזה', body } }));
      } catch (e) {
        notify('הטיוטה לא נשמרה', errorMessage(e), 'error');
        return;
      }
    }
    setSending(true);
  }

  const action = (path: string, msg: string) => () =>
    run(path, async () => {
      await refresh(await api<ContractDTO>(`/api/vendors/me/contracts/${id}/${path}`, { method: 'POST' }));
      notify(msg, undefined, 'success');
    });

  async function unsend() {
    if (!(await confirm('החזרה לטיוטה', 'הקישור שנשלח ללקוח יפסיק לעבוד. אחרי העריכה שולחים שוב.', 'החזרה לטיוטה'))) return;
    await action('unsend', 'החוזה חזר לטיוטה')();
  }

  async function cancel() {
    if (!(await confirm('ביטול החוזה', 'החוזה יסומן כמבוטל והלקוח לא יוכל לחתום עליו.', 'ביטול החוזה'))) return;
    await action('cancel', 'החוזה בוטל')();
  }

  const duplicate = () =>
    run('dup', async () => {
      const copy = await api<ContractDTO>(`/api/vendors/me/contracts/${id}/duplicate`, { method: 'POST' });
      await refresh();
      router.push(`/vendor/contracts/${copy.id}` as Href);
    });

  async function remove() {
    if (!(await confirm('מחיקת החוזה', 'למחוק את החוזה לצמיתות?', 'מחיקה'))) return;
    await run('del', async () => {
      await api(`/api/vendors/me/contracts/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: keys.contracts });
      router.replace('/vendor/contracts' as Href);
    });
  }

  const refill = () =>
    run('refill', async () => {
      if (dirty) await api(`/api/vendors/me/contracts/${id}`, { method: 'PUT', json: { title: title.trim() || c.title, body } });
      await refresh(await api<ContractDTO>(`/api/vendors/me/contracts/${id}/refill`, { method: 'POST' }));
      notify('הפרטים עודכנו מכרטיס הלקוח', undefined, 'success');
    });

  function print() {
    if (c!.token) {
      const url = `${API_URL}/api/contracts/${c!.token}/print`;
      if (Platform.OS === 'web') window.open(url, '_blank');
      else void Linking.openURL(url);
    } else if (Platform.OS === 'web') {
      window.open(`${API_URL}/api/vendors/me/contracts/${id}/print`, '_blank');
    } else {
      notify('הדפסה', 'אפשר להדפיס טיוטה מהאתר במחשב, או אחרי השליחה מכל מכשיר.');
    }
  }

  const waText = `שלום ${c.clientName}, מצורף ${c.title} מ${vendor.businessName} לקריאה וחתימה:\n${link ?? ''}`;
  const phone = c.clientPhone?.replace(/\D/g, '').replace(/^0/, '');

  return (
    <Screen back backTo="/vendor/contracts" eyebrow={c.title} title={c.clientName} right={<ContractStatusPill status={c.status} />}>
      {draft ? (
        <>
          <Segmented
            options={[
              { key: 'preview', label: 'תצוגה' },
              { key: 'edit', label: 'עריכת טקסט' },
            ]}
            value={mode}
            onChange={setMode}
          />
          {blanks.length ? (
            <View style={[styles.banner, { backgroundColor: '#FFF3CD' }]} testID="open-blanks">
              <Feather name="edit-2" size={16} color="#7A5A22" />
              <Text variant="bodySmall" color="#7A5A22" style={{ flex: 1 }}>
                {`למלא לפני שליחה: ${blanks.join(' · ')}. אפשר לכתוב בעריכת הטקסט, או לבקש מה-AI.`}
              </Text>
            </View>
          ) : null}
          {mode === 'edit' ? (
            <View style={{ gap: space.md }}>
              <TextField label="שם המסמך" value={title} onChangeText={setTitle} />
              <BodyEditor value={body} onChange={setBody} />
            </View>
          ) : (
            <DocumentView body={body} />
          )}
          <View style={styles.row}>
            <Button label="שינוי עם AI" icon="zap" variant="soft" style={{ flex: 1 }} onPress={() => setAi(true)} testID="ai-edit" />
            {dirty ? <Button label="שמירה" icon="save" variant="outline" style={{ flex: 1 }} loading={busy === 'save'} onPress={() => void save()} testID="save-contract" /> : null}
          </View>
          {c.leadId ? (
            <Button label="עדכון הפרטים מכרטיס הלקוח" icon="refresh-cw" variant="ghost" size="sm" loading={busy === 'refill'} onPress={() => void refill()} />
          ) : null}
          <Button label="חתימה ושליחה ללקוח" icon="send" onPress={() => void openSend()} testID="open-send" />
        </>
      ) : (
        <>
          {c.status === 'sent' ? (
            <View style={styles.card}>
              <Text variant="h3">ממתין לחתימת הלקוח</Text>
              <Text variant="bodySmall" color={colors.inkSoft}>
                {[c.sentAt ? `נשלח ${formatDateTime(c.sentAt)}` : null, c.viewedAt ? `נפתח ${formatDateTime(c.viewedAt)}` : 'עוד לא נפתח'].filter(Boolean).join(' · ')}
              </Text>
              {link ? (
                <View style={styles.row}>
                  <Button label="שיתוף הקישור" icon="share-2" size="sm" style={{ flex: 1 }} onPress={() => void shareLink(link, c.title, waText)} />
                  <Button label="העתקה" icon="copy" size="sm" variant="outline" style={{ flex: 1 }} onPress={() => void copyLink(link)} />
                  {phone ? (
                    <Button
                      label="WhatsApp"
                      icon="message-circle"
                      size="sm"
                      variant="soft"
                      style={{ flex: 1 }}
                      onPress={() => void Linking.openURL(`https://wa.me/972${phone}?text=${encodeURIComponent(waText)}`)}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
          {c.status === 'signed' && c.signer ? (
            <View style={[styles.card, { backgroundColor: colors.successSoft }]} testID="signed-card">
              <Text variant="h3" color={colors.success}>
                החוזה נחתם
              </Text>
              <Text variant="bodySmall">{`${c.signer.name}${c.signer.idNumber ? ` · ת.ז. ${c.signer.idNumber}` : ''}`}</Text>
              <Text variant="caption" color={colors.inkSoft}>
                {`${formatDateTime(c.signer.signedAt)}${c.signer.ip ? ` · IP ${c.signer.ip}` : ''}`}
              </Text>
              <Text variant="caption" color={colors.inkMuted} selectable>{`מזהה מסמך: ${c.signer.hash.slice(0, 16)}…`}</Text>
            </View>
          ) : null}
          {c.status === 'cancelled' ? (
            <View style={[styles.banner, { backgroundColor: colors.dangerSoft }]}>
              <Text variant="bodySmall" color={colors.danger}>
                {`החוזה בוטל${c.cancelledAt ? ` ב-${formatDateTime(c.cancelledAt)}` : ''}.`}
              </Text>
            </View>
          ) : null}
          <DocumentView
            body={c.body}
            signatures={{ vendor: c.vendorSignature, vendorName: vendor.businessName, client: c.signer?.signature, clientName: c.signer?.name }}
          />
        </>
      )}

      <View style={styles.row}>
        <Button label="הדפסה / PDF" icon="printer" variant="outline" size="sm" style={{ flex: 1 }} onPress={print} />
        <Button label="שכפול" icon="copy" variant="outline" size="sm" style={{ flex: 1 }} loading={busy === 'dup'} onPress={() => void duplicate()} />
      </View>
      <View style={styles.row}>
        {c.leadId ? <Button label="כרטיס הלקוח" icon="user" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => router.push(`/vendor/lead/${c.leadId}` as Href)} /> : null}
        {c.status === 'sent' ? <Button label="החזרה לטיוטה" icon="rotate-ccw" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => void unsend()} /> : null}
        {c.status === 'sent' || c.status === 'signed' ? (
          <Button label="ביטול החוזה" icon="x-circle" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => void cancel()} />
        ) : null}
        {c.status === 'draft' || c.status === 'cancelled' ? (
          <Button label="מחיקה" icon="trash-2" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => void remove()} />
        ) : null}
      </View>
      <LegalNote />

      {ai ? <AiEditSheet body={body} visible onClose={() => setAi(false)} onAccept={(b) => setBody(b)} /> : null}
      {sending ? (
        <SendSheet
          contract={c}
          visible
          onClose={() => setSending(false)}
          onSent={async (res) => {
            setSending(false);
            await refresh(res.contract);
            notify('החוזה נשלח', res.postedToChat ? 'הזוג קיבל אותו בצ׳אט. אפשר גם לשלוח את הקישור.' : 'שלחו ללקוח את הקישור לחתימה.', 'success');
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.sm },
  card: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.goldSoft },
  label: { fontFamily: fonts.bodyMedium },
});
