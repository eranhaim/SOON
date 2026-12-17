import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import {
  CONTRACT_FIELD_LABELS as F,
  effectiveFields,
  fieldsIn,
  formatAgorot,
  LEAD_STATUS_LABELS,
  missingFields,
  parseDocument,
  publicText,
  renumberDocument,
  sanitizeDocument,
  type ContractDTO,
  type ContractSaveResult,
  type ContractSendResult,
  type LeadStatus,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { AiEditSheet } from '@/components/contracts/AiEditSheet';
import { DocEditor, withFieldClause } from '@/components/contracts/DocEditor';
import { DocumentView } from '@/components/contracts/DocumentView';
import { FieldsPanel } from '@/components/contracts/FieldsPanel';
import { SendSheet } from '@/components/contracts/SendSheet';
import { ContractStatusPill, LegalNote } from '@/components/contracts/StatusPill';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { EmptyState } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { confirm, notify } from '@/lib/confirm';
import { formatDateTime } from '@/lib/dates';
import { copyLink, shareLink, webUrl } from '@/lib/links';
import { keys, useApiQuery } from '@/lib/query';
import { useOwnVendor } from '@/lib/vendor-context';
import { colors, fonts, radius, space } from '@/theme/tokens';

type Draft = { title: string; body: string; fields: Record<string, string> };
type SaveState = 'saved' | 'saving' | 'error';

const AUTOSAVE_MS = 1200;
const keyOf = (d: Draft, sync: boolean) => JSON.stringify([d.title.trim(), d.body, d.fields, sync]);

/**
 * One client contract. A draft opens straight in the editor: the details on top fill every place
 * in the text, the text is edited in place, and everything saves by itself. Sending warns about
 * empty details but does not block; it books the client and adds the event to the calendar.
 */
export default function ContractScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApiQuery<ContractDTO>(keys.contract(id), `/api/vendors/me/contracts/${id}`);
  const qc = useQueryClient();
  const { vendor } = useOwnVendor();
  const c = q.data;

  const [draft, setDraft] = useState<Draft | null>(null);
  const [sync, setSync] = useState(true);
  const [saved, setSaved] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState<string>();
  const [leadUpdated, setLeadUpdated] = useState<string[]>([]);
  const [ai, setAi] = useState(false);
  const [sending, setSending] = useState<{ allowBlanks: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // The local copy follows the server only when it becomes another contract or another status
  // (sent, back to draft…) or after a refill; saving does not reset what the vendor is typing.
  const [stamp, setStamp] = useState('');
  const [resets, setResets] = useState(0);
  const want = c ? `${c.id}|${c.status}|${resets}` : '';
  if (c && want !== stamp) {
    const d = { title: c.title, body: c.body, fields: c.fields ?? {} };
    setStamp(want);
    setDraft(d);
    setSaved(keyOf(d, sync));
    setSaveState('saved');
    setSaveError(undefined);
  }

  // Refs for the save that runs after a pause, before sending and when leaving the screen.
  const live = useRef({ c, draft, sync, saved });
  useLayoutEffect(() => {
    live.current = { c, draft, sync, saved };
  });
  const inflight = useRef<Promise<boolean> | null>(null);
  const deleted = useRef(false);

  const flush = useCallback(async (): Promise<boolean> => {
    if (inflight.current) await inflight.current;
    const { c: cur, draft: d, sync: s, saved: last } = live.current;
    if (!cur || !d || cur.status !== 'draft' || deleted.current) return true;
    const k = keyOf(d, s);
    if (k === last) return true;
    const run = (async () => {
      setSaveState('saving');
      try {
        const res = await api<ContractSaveResult>(`/api/vendors/me/contracts/${cur.id}`, {
          method: 'PUT',
          json: { ...(d.title.trim() ? { title: d.title.trim() } : {}), body: d.body, fields: d.fields, syncLead: Boolean(cur.lead) && s },
        });
        const { leadUpdated: updated, ...dto } = res;
        qc.setQueryData(keys.contract(cur.id), dto);
        live.current.saved = k;
        setSaved(k);
        setSaveState('saved');
        setSaveError(undefined);
        if (updated.length) {
          setLeadUpdated(updated);
          void qc.invalidateQueries({ queryKey: keys.leads });
        }
        return true;
      } catch (e) {
        setSaveState('error');
        setSaveError(errorMessage(e));
        return false;
      } finally {
        inflight.current = null;
      }
    })();
    inflight.current = run;
    return run;
  }, [qc]);

  const isDraft = c?.status === 'draft';
  const current = draft ? keyOf(draft, sync) : '';
  const dirty = Boolean(isDraft && draft && current !== saved);

  // Save a moment after the vendor stops typing.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void flush(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [dirty, current, flush]);

  // Leaving the screen saves what is left and refreshes the list.
  useEffect(
    () => () => {
      void flush().then(() => qc.invalidateQueries({ queryKey: keys.contracts }));
    },
    [flush, qc],
  );

  const values = useMemo(() => effectiveFields(c?.defaults ?? {}, draft?.fields ?? {}), [c?.defaults, draft?.fields]);

  if (q.isError && !c) {
    return (
      <Screen back backTo="/vendor/contracts" title="החוזה">
        <EmptyState
          icon="file-text"
          title="החוזה לא נמצא"
          body={errorMessage(q.error)}
          action={<Button label="לכל החוזים" variant="outline" onPress={() => router.replace('/vendor/contracts' as Href)} />}
        />
      </Screen>
    );
  }
  if (q.isPending || !c || !draft) return <Loading />;

  const link = c.token ? webUrl(`/sign/${c.token}`) : null;
  const clientName = (isDraft ? values[F.clientName]?.trim() : '') || c.clientName;
  const update = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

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

  /** A new server copy that replaces the local one (refill, unsend, cancel…). */
  async function adopt(next: ContractDTO, reset = false) {
    qc.setQueryData(keys.contract(id), next);
    if (reset) setResets((n) => n + 1);
    await qc.invalidateQueries({ queryKey: keys.contracts, exact: true });
  }

  async function openSend() {
    if (!(await flush())) {
      notify('הטיוטה לא נשמרה', live.current.c ? saveError : undefined, 'error');
      return;
    }
    const d = live.current.draft ?? draft!;
    if (!parseDocument(d.body).some((b) => b.kind === 'p')) {
      notify('החוזה ריק', 'כתבו לפחות סעיף אחד לפני השליחה.', 'error');
      return;
    }
    const missing = missingFields(d.body, values);
    if (missing.length) {
      const ok = await confirm(
        'שים לב, חסר מידע',
        `חסר מידע בשדות הבאים: ${missing.join(', ')}. השדות יופיעו בחוזה כקו ריק למילוי. האם לשלוח בכל זאת?`,
        'לשלוח בכל זאת',
        { cancelLabel: 'חזרה למילוי' },
      );
      if (!ok) return;
    }
    setSending({ allowBlanks: missing.length > 0 });
  }

  async function onSent(res: ContractSendResult) {
    setSending(null);
    qc.setQueryData(keys.contract(id), res.contract);
    await Promise.all(
      [keys.contracts, keys.leads, keys.calendar, keys.dashboard, keys.conversations].map((k) => qc.invalidateQueries({ queryKey: k })),
    );
    const a = res.automation;
    const status = a.leadStatus ? (LEAD_STATUS_LABELS[a.leadStatus as LeadStatus] ?? a.leadStatus) : null;
    const parts = ['החוזה נשלח'];
    if (a.leadCreated && status) parts.push(`נפתח כרטיס לקוח ב'${status}'`);
    else if (a.statusChanged && status) parts.push(`הלקוח עבר ל'${status}'`);
    if (a.calendarAdded) parts.push('האירוע נוסף ליומן');
    notify(parts.join(' · '), res.postedToChat ? 'הזוג קיבל את החוזה בצ׳אט. אפשר גם לשלוח את הקישור.' : 'שלחו ללקוח את הקישור לחתימה.', 'success');

    if (a.depositAgorot && a.depositAgorot > 0 && a.leadId) {
      const ok = await confirm(
        'להוציא קבלה על המקדמה?',
        `בחוזה רשומה מקדמה של ${formatAgorot(a.depositAgorot)}. כשהיא משולמת, אפשר להוציא עליה קבלה מכאן.`,
        'להוצאת קבלה',
        { cancelLabel: 'לא עכשיו' },
      );
      if (ok) router.push({ pathname: '/vendor/document/new', params: { leadId: a.leadId, kind: 'receipt', deposit: String(a.depositAgorot) } } as Href);
    }
  }

  const post = (path: string, msg: string, reset = false) =>
    run(path, async () => {
      await adopt(await api<ContractDTO>(`/api/vendors/me/contracts/${id}/${path}`, { method: 'POST' }), reset);
      notify(msg, undefined, 'success');
    });

  async function unsend() {
    if (!(await confirm('החזרה לטיוטה', 'הקישור שנשלח ללקוח יפסיק לעבוד. אחרי העריכה שולחים שוב.', 'החזרה לטיוטה'))) return;
    await post('unsend', 'החוזה חזר לטיוטה', true);
  }

  async function cancel() {
    if (!(await confirm('ביטול החוזה', 'החוזה יסומן כמבוטל והלקוח לא יוכל לחתום עליו.', 'ביטול החוזה'))) return;
    await post('cancel', 'החוזה בוטל');
  }

  async function refill() {
    if (!(await flush())) return notify('הטיוטה לא נשמרה', saveError, 'error');
    await post('refill', 'הפרטים מולאו מחדש מכרטיס הלקוח', true);
  }

  const duplicate = () =>
    run('dup', async () => {
      await flush();
      const copy = await api<ContractDTO>(`/api/vendors/me/contracts/${id}/duplicate`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: keys.contracts, exact: true });
      router.push(`/vendor/contracts/${copy.id}` as Href);
    });

  async function remove() {
    if (!(await confirm('מחיקת החוזה', 'למחוק את החוזה לצמיתות?', 'מחיקה'))) return;
    await run('del', async () => {
      await api(`/api/vendors/me/contracts/${id}`, { method: 'DELETE' });
      deleted.current = true;
      await qc.invalidateQueries({ queryKey: keys.contracts, exact: true });
      router.replace('/vendor/contracts' as Href);
    });
  }

  async function print() {
    if (Platform.OS === 'web') {
      // The vendor's own copy, with the full signing record. The tab opens at once (a later
      // window.open is blocked by browsers) and loads after the last edits are saved.
      const url = `${API_URL}/api/vendors/me/contracts/${id}/print`;
      if (!dirty) return void window.open(url, '_blank');
      const tab = window.open('', '_blank');
      await flush();
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
    } else if (c!.token) void Linking.openURL(`${API_URL}/api/contracts/${c!.token}/print`);
    else notify('הדפסה', 'אפשר להדפיס טיוטה מהאתר במחשב, או אחרי השליחה מכל מכשיר.');
  }

  const waText = `שלום${clientName ? ` ${clientName}` : ''}, מצורף ${c.title} מ${vendor.businessName} לקריאה וחתימה:\n${link ?? ''}`;
  const phone = c.clientPhone?.replace(/\D/g, '').replace(/^0/, '');

  return (
    <Screen back backTo="/vendor/contracts" eyebrow={isDraft ? draft.title || c.title : c.title} title={clientName || 'ללא שם לקוח'} right={<ContractStatusPill status={c.status} />}>
      {isDraft ? (
        <>
          <View style={styles.bar}>
            <Button label="עריכה עם AI" icon="zap" variant="soft" size="sm" onPress={() => setAi(true)} testID="ai-edit" />
            <View style={styles.saveState} testID="save-state">
              {saveState === 'error' ? (
                <>
                  <Feather name="alert-circle" size={14} color={colors.danger} />
                  <Text variant="caption" color={colors.danger} numberOfLines={2} style={{ flexShrink: 1 }}>
                    {`לא נשמר${saveError ? `: ${saveError}` : ''}`}
                  </Text>
                </>
              ) : saveState === 'saving' ? (
                <Text variant="caption" color={colors.inkSoft}>
                  שומר…
                </Text>
              ) : !dirty ? (
                <>
                  <Feather name="check" size={14} color={colors.success} />
                  <Text variant="caption" color={colors.inkSoft}>
                    נשמר
                  </Text>
                </>
              ) : null}
              {dirty || saveState === 'error' ? (
                <Button label="שמירה" icon="save" variant="outline" size="sm" loading={saveState === 'saving'} onPress={() => void flush()} testID="save-contract" />
              ) : null}
            </View>
          </View>

          <TextField label="שם המסמך" value={draft.title} onChangeText={(t) => update({ title: t })} testID="contract-title" />

          <FieldsPanel
            body={draft.body}
            defaults={c.defaults}
            fields={draft.fields}
            onChange={(fields) => update({ fields })}
            onAddField={(label, value) =>
              setDraft((d) =>
                d ? { ...d, fields: { ...d.fields, [label]: value }, body: fieldsIn(d.body).includes(label) ? d.body : withFieldClause(d.body, label) } : d,
              )
            }
            lead={c.lead}
            sync={sync}
            onSync={setSync}
            leadUpdated={leadUpdated}
            onRefill={() => void refill()}
            refilling={busy === 'refill'}
          />

          <View style={{ gap: 2 }}>
            <Text variant="h3">המסמך</Text>
            <Text variant="caption" color={colors.inkSoft}>
              לוחצים על כותרת או פסקה כדי לערוך אותה. השדות מתמלאים מהפרטים שלמעלה.
            </Text>
          </View>
          <DocEditor body={draft.body} values={values} onChange={(body) => update({ body })} />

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
            body={publicText(c.body, c.fields ?? {})}
            lines
            signatures={{ vendor: c.vendorSignature, vendorName: vendor.businessName, client: c.signer?.signature, clientName: c.signer?.name }}
          />
        </>
      )}

      <View style={styles.row}>
        <Button label="הדפסה / PDF" icon="printer" variant="outline" size="sm" style={{ flex: 1 }} onPress={() => void print()} />
        <Button label="שכפול" icon="copy" variant="outline" size="sm" style={{ flex: 1 }} loading={busy === 'dup'} onPress={() => void duplicate()} />
      </View>
      <View style={styles.row}>
        {c.leadId ? <Button label="כרטיס הלקוח" icon="user" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => router.push(`/vendor/lead/${c.leadId}` as Href)} /> : null}
        {c.status === 'sent' ? <Button label="החזרה לטיוטה" icon="rotate-ccw" variant="ghost" size="sm" style={{ flex: 1 }} loading={busy === 'unsend'} onPress={() => void unsend()} /> : null}
        {c.status === 'sent' || c.status === 'signed' ? (
          <Button label="ביטול החוזה" icon="x-circle" variant="ghost" size="sm" style={{ flex: 1 }} loading={busy === 'cancel'} onPress={() => void cancel()} />
        ) : null}
        {c.status === 'draft' || c.status === 'cancelled' ? (
          <Button label="מחיקה" icon="trash-2" variant="ghost" size="sm" style={{ flex: 1 }} loading={busy === 'del'} onPress={() => void remove()} />
        ) : null}
      </View>
      <LegalNote />

      {ai ? (
        <AiEditSheet
          body={draft.body}
          values={values}
          visible
          onClose={() => setAi(false)}
          onAccept={(b) => update({ body: renumberDocument(sanitizeDocument(b)) })}
        />
      ) : null}
      {sending ? (
        <SendSheet
          contract={c}
          visible
          allowBlanks={sending.allowBlanks}
          preview={{ body: draft.body, values }}
          onClose={() => setSending(null)}
          onSent={(res) => void onSent(res)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  saveState: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.sm },
  card: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.goldSoft },
  label: { fontFamily: fonts.bodyMedium },
});
