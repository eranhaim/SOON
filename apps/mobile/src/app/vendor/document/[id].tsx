import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { formatAgorot, PAYMENT_METHODS, type ClientDocumentDTO, type VendorAccountDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { Logo } from '@/components/Logo';
import { Loading, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { EmptyState, ListRow } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDateTime, formatDayDots } from '@/lib/dates';
import { docKeys, docNumber, documentFile, kindLabel, printDocument, saveBlob, sharePdf, whatsappUrl } from '@/lib/documents';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

const web = Platform.OS === 'web';

/** One issued document: preview, the PDF (share / print / download), send, and cancel. */
export default function DocumentView() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApiQuery<ClientDocumentDTO>(docKeys.one(id), `/api/vendors/me/documents/${id}`);
  const account = useApiQuery<VendorAccountDTO>(keys.account, '/api/vendors/me/account').data;
  const mail = useApiMutation<ClientDocumentDTO>({ setData: docKeys.one(id), invalidate: [docKeys.all] });
  const cancel = useApiMutation<ClientDocumentDTO>({ setData: docKeys.one(id), invalidate: [docKeys.all, keys.leads] });
  const [pdf, setPdf] = useState<{ key: string; file: File } | null>(null);
  const [busy, setBusy] = useState<'share' | 'print' | 'download' | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();

  const d = q.data;
  // Web: fetch the PDF ahead, so "share" runs straight from the tap (Safari needs that).
  // A cancelled document has a new PDF (with the stamp), so the key includes the cancel time.
  const pdfKey = d ? `${d.id}:${d.cancelledAt ?? ''}` : null;
  const file = pdf && pdf.key === pdfKey ? pdf.file : null;
  useEffect(() => {
    if (!web || !d) return;
    let live = true;
    const key = `${d.id}:${d.cancelledAt ?? ''}`;
    documentFile(d)
      .then((f) => live && setPdf({ key, file: f }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [d]);

  if (q.isPending) return <Loading />;
  if (!d) {
    return (
      <Screen back backTo="/vendor/documents" title="מסמך">
        <EmptyState
          icon="file-text"
          title="המסמך לא נמצא"
          body={q.error ? errorMessage(q.error) : 'ייתכן שהקישור שגוי.'}
          action={<Button label="למסמכים שלי" variant="outline" onPress={() => router.replace('/vendor/documents' as Href)} />}
        />
      </Screen>
    );
  }

  const kind = kindLabel(d.kind);
  const number = docNumber(d.number);
  const method = PAYMENT_METHODS.find((p) => p.key === d.paymentMethod)?.label;
  const cancelled = Boolean(d.cancelledAt);
  const accountant = account?.settings.accountantEmail ?? null;
  const message = [`שלום ${d.clientName},`, `מצורפת ${kind} מס׳ ${number} מ${d.issuer.businessName} על סך ${formatAgorot(d.amountAgorot)}.`, `לצפייה ולהורדה: ${d.pdfUrl}`].join(
    '\n',
  );

  async function run(kind: 'share' | 'print' | 'download') {
    setBusy(kind);
    try {
      if (kind === 'print') await printDocument(d!);
      else if (kind === 'download') {
        const f = file ?? (await documentFile(d!));
        saveBlob(f, f.name);
        notify('הקובץ ירד למחשב', f.name);
      } else {
        const r = await sharePdf(d!, file);
        if (r === 'downloaded') notify('הקובץ ירד למחשב', 'אפשר לצרף אותו להודעה או למייל.');
      }
    } catch (err) {
      notify(kind === 'print' ? 'ההדפסה נכשלה' : 'לא הצלחנו להכין את הקובץ', errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function sendToAccountant() {
    try {
      await mail.mutateAsync({ path: `/api/vendors/me/documents/${d!.id}/email`, json: { to: 'accountant' } });
      notify('נשלח לרואה החשבון', accountant ?? undefined, 'success');
    } catch (err) {
      notify('השליחה נכשלה', errorMessage(err), 'error');
    }
  }

  async function doCancel() {
    if (reason.trim().length < 2) return setReasonError('כתבו סיבה קצרה');
    const ok = await confirm(
      `לבטל את ${kind} ${number}?`,
      'המסמך יישאר בתיק עם המספר שלו ויסומן "מבוטל". אי אפשר לבטל את הביטול.',
      'ביטול המסמך',
      { destructive: true, cancelLabel: 'חזרה' },
    );
    if (!ok) return;
    try {
      await cancel.mutateAsync({ path: `/api/vendors/me/documents/${d!.id}/cancel`, json: { reason: reason.trim() } });
      setCancelOpen(false);
      setReason('');
      notify(`${kind} ${number} בוטלה`, account?.mailAvailable && accountant ? 'רואה החשבון יקבל הודעה על הביטול.' : undefined, 'success');
    } catch (err) {
      setReasonError(errorMessage(err));
    }
  }

  return (
    <Screen back backTo="/vendor/documents" title={`${kind} ${number}`} subtitle={d.clientName} refreshing={q.isRefetching} onRefresh={() => q.refetch()}>
      {cancelled ? (
        <View style={styles.cancelBanner}>
          <Feather name="slash" size={16} color={colors.danger} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body" color={colors.danger} style={{ fontFamily: fonts.bodyMedium }}>
              {`המסמך בוטל · ${formatDayDots(d.cancelledAt!.slice(0, 10))}`}
            </Text>
            {d.cancelReason ? <Text variant="caption" color={colors.inkSoft}>{`סיבה: ${d.cancelReason}`}</Text> : null}
            <Text variant="caption" color={colors.inkMuted}>
              המספר נשמר ולא יינתן למסמך אחר.
            </Text>
          </View>
        </View>
      ) : null}

      <Paper d={d} kind={kind} number={number} method={method} cancelled={cancelled} />

      {/* The PDF */}
      <View style={styles.actions}>
        {web ? (
          <>
            <Button label="שיתוף הקובץ" icon="share-2" style={{ flex: 1 }} loading={busy === 'share'} onPress={() => run('share')} />
            <Button label="הדפסה" icon="printer" variant="outline" style={{ flex: 1 }} loading={busy === 'print'} onPress={() => run('print')} />
          </>
        ) : (
          <Button label="שיתוף / הדפסה של ה־PDF" icon="share-2" style={{ flex: 1 }} loading={busy === 'share'} onPress={() => run('share')} />
        )}
      </View>
      {web ? (
        <Button label="הורדת ה־PDF" icon="download" variant="ghost" size="sm" loading={busy === 'download'} onPress={() => run('download')} />
      ) : null}

      {/* To the client: a link to the PDF */}
      {!cancelled ? (
        <View style={{ gap: space.sm }}>
          <Text variant="eyebrow" color={colors.gold}>
            שליחה ללקוח
          </Text>
          <View style={styles.actions}>
            <Button
              label="WhatsApp"
              icon="message-circle"
              variant="soft"
              style={{ flex: 1 }}
              onPress={() => Linking.openURL(d.clientPhone ? whatsappUrl(d.clientPhone, message) : `https://wa.me/?text=${encodeURIComponent(message)}`)}
            />
            <Button
              label="מייל"
              icon="mail"
              variant="soft"
              style={{ flex: 1 }}
              onPress={() =>
                Linking.openURL(
                  `mailto:${d.clientEmail ?? ''}?subject=${encodeURIComponent(`${kind} ${number} · ${d.issuer.businessName}`)}&body=${encodeURIComponent(message)}`,
                )
              }
            />
          </View>
          <Text variant="caption" color={colors.inkMuted}>
            ההודעה כוללת קישור אישי לקובץ ה־PDF.
          </Text>
        </View>
      ) : null}

      {/* The accountant */}
      <View style={styles.accountant}>
        <Feather name="briefcase" size={16} color={colors.ink} />
        <View style={{ flex: 1, gap: 2 }}>
          {!account ? null : !account.mailAvailable ? (
            <Text variant="bodySmall" color={colors.inkSoft}>
              שליחת מיילים עוד לא פעילה. בינתיים שתפו את ה־PDF ידנית.
            </Text>
          ) : accountant ? (
            <>
              <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>{`רואה החשבון: ${accountant}`}</Text>
              <Text variant="caption" color={colors.inkMuted}>
                {d.emailedAt ? `נשלח במייל · ${formatDateTime(d.emailedAt)}` : 'עוד לא נשלח'}
              </Text>
            </>
          ) : (
            <Text variant="bodySmall" color={colors.inkSoft}>
              הוסיפו את המייל של רואה החשבון, וכל מסמך יישלח אליו אוטומטית.
            </Text>
          )}
        </View>
        {account?.mailAvailable && accountant ? (
          <Button label={d.emailedAt ? 'שליחה שוב' : 'שליחה'} size="sm" variant="outline" loading={mail.isPending} onPress={sendToAccountant} />
        ) : account?.mailAvailable ? (
          <Button label="להגדרות" size="sm" variant="outline" onPress={() => router.push('/vendor/settings' as Href)} />
        ) : null}
      </View>

      {d.leadId ? (
        <ListRow icon="user" label="לכרטיס הלקוח" hint={d.clientName} onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: d.leadId! } })} />
      ) : null}

      {!cancelled ? (
        <Button label="ביטול מסמך" icon="slash" variant="ghost" onPress={() => (setReasonError(undefined), setCancelOpen(true))} />
      ) : null}

      <Sheet
        visible={cancelOpen}
        onClose={() => setCancelOpen(false)}
        eyebrow={`${kind} ${number}`}
        title="ביטול מסמך"
        footer={
          <>
            <Button label="חזרה" variant="ghost" style={{ flex: 1 }} onPress={() => setCancelOpen(false)} />
            <Button label="ביטול המסמך" icon="slash" style={{ flex: 2 }} loading={cancel.isPending} onPress={doCancel} />
          </>
        }>
        <Text variant="bodySmall" color={colors.inkSoft}>
          מסמך שהופק לא נמחק. אחרי הביטול הוא נשאר בתיק עם אותו מספר, מסומן &quot;מבוטל&quot;, והסיבה מודפסת עליו. אם צריך, הפיקו מסמך חדש ומתוקן.
        </Text>
        <TextField
          label="סיבת הביטול"
          placeholder="למשל: הסכום הוקלד בטעות"
          value={reason}
          maxLength={300}
          onChangeText={(t) => (setReason(t), setReasonError(undefined))}
          error={reasonError}
        />
      </Sheet>
    </Screen>
  );
}

/** A close preview of the printed document. The PDF is the official copy. */
function Paper({ d, kind, number, method, cancelled }: { d: ClientDocumentDTO; kind: string; number: string; method?: string; cancelled: boolean }) {
  const contact = [d.clientPhone, d.clientEmail].filter(Boolean).join(' · ');
  return (
    <View style={[styles.paper, cancelled && { opacity: 0.75 }]}>
      {cancelled ? (
        <View style={styles.stamp} pointerEvents="none">
          <Text style={styles.stampText}>מבוטל</Text>
        </View>
      ) : null}
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.biz}>{d.issuer.businessName}</Text>
          {d.issuer.taxId ? <Text variant="caption" color={colors.inkSoft}>{`עוסק / ח.פ ${d.issuer.taxId}`}</Text> : null}
          {d.issuer.address ? <Text variant="caption" color={colors.inkSoft}>{d.issuer.address}</Text> : null}
          {[d.issuer.phone, d.issuer.email].filter(Boolean).length ? (
            <Text variant="caption" color={colors.inkSoft}>
              {[d.issuer.phone, d.issuer.email].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={styles.kind}>{kind}</Text>
          <Text variant="caption" color={colors.inkSoft}>{`מס׳ ${number}`}</Text>
          <Text variant="caption" color={colors.inkSoft}>
            {formatDayDots(d.issuedOn)}
          </Text>
        </View>
      </View>

      <View style={styles.rule} />
      <Text variant="eyebrow" color={colors.inkMuted}>
        לכבוד
      </Text>
      <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
        {d.clientName}
      </Text>
      {d.clientIdNumber ? <Text variant="caption" color={colors.inkSoft}>{`ת.ז. / ח.פ ${d.clientIdNumber}`}</Text> : null}
      {d.clientAddress ? <Text variant="caption" color={colors.inkSoft}>{d.clientAddress}</Text> : null}
      {contact ? (
        <Text variant="caption" color={colors.inkSoft}>
          {contact}
        </Text>
      ) : null}

      <View style={styles.table}>
        <View style={[styles.tr, styles.th]}>
          <Text style={[styles.td, { flex: 1 }, styles.thText]}>תיאור</Text>
          <Text style={[styles.td, styles.thText, { width: 110 }]}>סכום</Text>
        </View>
        <View style={styles.tr}>
          <Text style={[styles.td, { flex: 1 }]}>{d.description}</Text>
          <Text style={[styles.td, { width: 110 }]}>{formatAgorot(d.amountAgorot)}</Text>
        </View>
        <View style={[styles.tr, styles.total]}>
          <Text style={[styles.td, { flex: 1 }, styles.thText]}>{d.kind === 'receipt' ? 'סה״כ התקבל' : 'סה״כ'}</Text>
          <Text style={[styles.td, { width: 110, fontFamily: fonts.displayMedium, fontSize: 18 }]}>{formatAgorot(d.amountAgorot)}</Text>
        </View>
      </View>
      {method ? <Text variant="bodySmall">{`אמצעי תשלום: ${method}`}</Text> : null}

      <View style={styles.foot}>
        <Logo variant="symbol" size={20} />
        <Text variant="caption" color={colors.inkMuted} style={{ flex: 1 }}>
          הופק באמצעות SOON. המסמך שמור ב&quot;המסמכים שלי&quot;.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  paper: { borderRadius: radius.md, ...shadow.sm, backgroundColor: colors.surface, padding: space.lg, gap: space.sm, overflow: 'hidden' },
  stamp: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    borderWidth: 3,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    paddingHorizontal: space.lg,
    paddingVertical: 4,
    transform: [{ rotate: '-14deg' }],
    zIndex: 2,
  },
  stampText: { fontFamily: fonts.display, fontSize: 40, lineHeight: 48, color: colors.danger, letterSpacing: 4 },
  head: { flexDirection: 'row', gap: space.md },
  biz: { fontFamily: fonts.displayMedium, fontSize: 20, color: colors.ink },
  kind: { fontFamily: fonts.display, fontSize: 24, color: colors.ink },
  rule: { height: 1, backgroundColor: colors.ink, marginVertical: space.sm },
  table: { marginTop: space.md },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 10 },
  th: { borderBottomColor: colors.ink },
  total: { borderBottomWidth: 0, borderTopWidth: 1, borderTopColor: colors.ink },
  td: { fontFamily: fonts.body, fontSize: 14, color: colors.ink, paddingHorizontal: 4 },
  thText: { fontFamily: fonts.bodyMedium, fontSize: 12 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.lg, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.line },
  actions: { flexDirection: 'row', gap: space.sm },
  accountant: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.offWhite },
  cancelBanner: { borderRadius: radius.md, flexDirection: 'row', gap: space.sm, padding: space.md, backgroundColor: colors.dangerSoft },
});
