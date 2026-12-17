import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  agorotToShekelsInput,
  DOCUMENT_KINDS,
  formatAgorot,
  LEAD_STATUS_LABELS,
  shekelsToAgorot,
  todayIso,
  type DocumentIssuedDTO,
  type DocumentKind,
  type DocumentPrefillDTO,
  type LeadsDTO,
  type PaymentMethod,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { PaymentMethodChips } from '@/components/crm/receipts';
import { DateField } from '@/components/DateField';
import { Loading, Screen } from '@/components/Screen';
import { Segmented } from '@/components/Segmented';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { EmptyState, ListRow } from '@/components/ui';
import { ApiError, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDayDots } from '@/lib/dates';
import { docKeys, docNumber, kindLabel } from '@/lib/documents';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

/** deposit: a contract's deposit (agorot) when the vendor came from a sent contract. */
type Source = { kind: DocumentKind; leadId: string | null; paymentId: string | null; deposit: string | null };
type Form = {
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientAddress: string;
  clientIdNumber: string;
  description: string;
  amount: string;
  issuedOn: string;
  paymentMethod: PaymentMethod | null;
};
type Field = keyof Form | 'amount';

const isKind = (k: unknown): k is DocumentKind => DOCUMENT_KINDS.some((d) => d.key === k);
const NEW_TITLE: Record<DocumentKind, string> = { receipt: 'קבלה חדשה', quote: 'הצעת מחיר חדשה', payment_request: 'דרישת תשלום חדשה' };
const SAVED: Record<DocumentKind, string> = { receipt: 'הקבלה נשמרה', quote: 'הצעת המחיר נשמרה', payment_request: 'דרישת התשלום נשמרה' };

function fromPrefill(p: DocumentPrefillDTO): Form {
  return {
    clientName: p.clientName,
    clientPhone: p.clientPhone ?? '',
    clientEmail: p.clientEmail ?? '',
    clientAddress: p.clientAddress ?? '',
    clientIdNumber: p.clientIdNumber ?? '',
    description: p.description,
    amount: p.amountAgorot ? agorotToShekelsInput(p.amountAgorot) : '',
    issuedOn: p.issuedOn || todayIso(),
    paymentMethod: p.paymentMethod,
  };
}

/**
 * Issue a receipt, quote or payment request. Opens prefilled from a client and one of their
 * payments (?kind&leadId&paymentId). The form is the draft: nothing is stored until "save",
 * which gives the next number, keeps the document in "my documents" and emails the copy.
 */
export default function NewDocument() {
  const params = useLocalSearchParams<{ kind?: string; leadId?: string; paymentId?: string; deposit?: string }>();
  const [src, setSrc] = useState<Source>({
    kind: isKind(params.kind) ? params.kind : 'receipt',
    leadId: params.leadId || null,
    paymentId: params.paymentId || null,
    deposit: params.deposit && /^\d{1,10}$/.test(params.deposit) ? params.deposit : null,
  });
  const qs = useMemo(() => {
    const u = new URLSearchParams({ kind: src.kind });
    if (src.leadId) u.set('leadId', src.leadId);
    if (src.paymentId) u.set('paymentId', src.paymentId);
    if (src.deposit) u.set('deposit', src.deposit);
    return u.toString();
  }, [src]);
  const q = useApiQuery<DocumentPrefillDTO>(docKeys.prefill(qs), `/api/vendors/me/documents/prefill?${qs}`);
  const save = useApiMutation<DocumentIssuedDTO>({ invalidate: [docKeys.all, keys.leads, keys.dashboard] });

  const [form, setForm] = useState<Form | null>(null);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [picker, setPicker] = useState(false);
  const applied = useRef<string | null>(null);
  const why = useRef<'init' | 'client' | 'kind'>('init');

  // Fill the form from the server's prefill: all of it at first or for another client;
  // on a kind change keep what was typed and take only the new amount / description.
  useEffect(() => {
    const p = q.data;
    if (!p || applied.current === qs) return;
    applied.current = qs;
    const next = fromPrefill(p);
    setForm((prev) => {
      if (!prev || why.current !== 'kind') return next;
      return {
        ...prev,
        description: next.description || prev.description,
        amount: next.amount || prev.amount,
        paymentMethod: src.kind === 'receipt' ? (prev.paymentMethod ?? next.paymentMethod) : null,
      };
    });
    if (why.current !== 'kind') setDirty(false);
  }, [q.data, qs, src.kind]);

  const p = q.data;
  if (!form || !p) {
    if (q.isError) {
      return (
        <Screen back backTo="/vendor/documents" title={NEW_TITLE[src.kind]}>
          <EmptyState
            icon="alert-circle"
            title="לא הצלחנו לפתוח את הטופס"
            body={errorMessage(q.error)}
            action={<Button label="נסו שוב" variant="outline" onPress={() => q.refetch()} />}
          />
        </Screen>
      );
    }
    return <Loading />;
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setDirty(true);
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const kind = kindLabel(src.kind);
  const existing = p.existing && p.kind === src.kind ? p.existing : null;
  const amount = shekelsToAgorot(form.amount);

  function leave() {
    if (router.canGoBack()) router.back();
    else router.replace('/vendor/documents' as Href);
  }

  async function discard() {
    if (dirty && !(await confirm('למחוק את הטיוטה?', 'הפרטים שמילאתם לא יישמרו.', 'מחיקת הטיוטה', { destructive: true, cancelLabel: 'המשך עריכה' }))) return;
    leave();
  }

  async function submit() {
    if (!form) return;
    const e: Partial<Record<Field, string>> = {};
    if (!form.clientName.trim()) e.clientName = 'מלאו את שם הלקוח';
    if (!form.description.trim()) e.description = 'כתבו על מה התשלום';
    if (!amount) e.amount = 'מלאו סכום';
    setErrors(e);
    if (Object.keys(e).length) return;
    const ok = await confirm(
      `להפיק ${kind} מס׳ ${docNumber(p!.nextNumber)}?`,
      `${formatAgorot(amount)} · ${form.clientName.trim()}\nאחרי השמירה אי אפשר לערוך את המסמך, רק לבטל אותו.`,
      'שמירה והפקה',
      { cancelLabel: 'חזרה לטופס' },
    );
    if (!ok) return;
    try {
      const doc = await save.mutateAsync({
        path: '/api/vendors/me/documents',
        json: {
          kind: src.kind,
          leadId: src.leadId,
          leadPaymentId: src.paymentId,
          clientName: form.clientName.trim(),
          clientPhone: form.clientPhone.trim() || null,
          clientEmail: form.clientEmail.trim() || null,
          clientAddress: form.clientAddress.trim() || null,
          clientIdNumber: form.clientIdNumber.trim() || null,
          description: form.description.trim(),
          amount,
          issuedOn: form.issuedOn,
          paymentMethod: src.kind === 'receipt' ? form.paymentMethod : null,
        },
      });
      notify(
        `${SAVED[src.kind]} ב"המסמכים שלי"`,
        doc.autoSend === 'accountant' ? 'נשלחה לרואה החשבון' : doc.autoSend === 'vendor' ? 'עותק נשלח למייל שלכם' : undefined,
        'success',
      );
      router.replace({ pathname: '/vendor/document/[id]', params: { id: doc.id } } as unknown as Href);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && typeof err.data.existingId === 'string') {
        const open = await confirm('המסמך כבר קיים', err.message, 'פתיחת המסמך', { cancelLabel: 'סגירה' });
        if (open) router.replace({ pathname: '/vendor/document/[id]', params: { id: err.data.existingId } } as unknown as Href);
        return;
      }
      const field = err instanceof ApiError ? (err.data.field as Field | undefined) : undefined;
      if (field && field in form) setErrors({ [field]: errorMessage(err) });
      else notify('השמירה נכשלה', errorMessage(err), 'error');
    }
  }

  return (
    <Screen back backTo="/vendor/documents" title={NEW_TITLE[src.kind]} subtitle="נשמר ב״המסמכים שלי״">
      <Segmented
        options={DOCUMENT_KINDS.map((k) => ({ key: k.key, label: k.label }))}
        value={src.kind}
        onChange={(k) => {
          why.current = 'kind';
          setSrc((s) => ({ ...s, kind: k }));
        }}
      />

      {existing ? (
        <View style={styles.warn}>
          <Feather name="alert-circle" size={16} color={colors.accent} />
          <View style={{ flex: 1, gap: space.sm }}>
            <Text variant="bodySmall">{`כבר הופקה ${kind} מס׳ ${docNumber(existing.number)} לתשלום הזה.`}</Text>
            <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
              <Button
                label={`פתיחת ${kind} ${docNumber(existing.number)}`}
                size="sm"
                onPress={() => router.replace({ pathname: '/vendor/document/[id]', params: { id: existing.id } } as unknown as Href)}
              />
              <Button
                label="מסמך חדש בלי שיוך לתשלום"
                size="sm"
                variant="outline"
                onPress={() => {
                  why.current = 'kind';
                  setSrc((s) => ({ ...s, paymentId: null, deposit: null }));
                }}
              />
            </View>
          </View>
        </View>
      ) : null}

      <View style={styles.numberCard}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="eyebrow" color={colors.gold}>
            {kind}
          </Text>
          <Text style={styles.number}>{`מס׳ ${docNumber(p.nextNumber)}`}</Text>
          <Text variant="caption" color={colors.inkMuted}>
            המספר נקבע סופית בשמירה
          </Text>
        </View>
        <View style={{ width: 170 }}>
          <DateField label="תאריך המסמך" value={form.issuedOn} onChange={(d) => set('issuedOn', d ?? todayIso())} />
        </View>
      </View>

      {/* Client */}
      <View style={{ gap: space.sm }}>
        <View style={styles.sectionHead}>
          <Text variant="h3" style={{ flex: 1 }}>
            לקוח
          </Text>
          <Button label={src.leadId ? 'החלפת לקוח' : 'בחירה מהלקוחות שלי'} icon="users" size="sm" variant="ghost" onPress={() => setPicker(true)} />
        </View>
        {src.leadId && src.paymentId ? (
          <Text variant="caption" color={colors.inkMuted}>
            משויך לתשלום בכרטיס הלקוח. הקבלה תופיע גם שם.
          </Text>
        ) : null}
        <TextField label="שם הלקוח" value={form.clientName} onChangeText={(t) => set('clientName', t)} error={errors.clientName} maxLength={160} />
        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <TextField label="טלפון" ltr keyboardType="phone-pad" value={form.clientPhone} onChangeText={(t) => set('clientPhone', t)} error={errors.clientPhone} />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              label="אימייל"
              ltr
              autoCapitalize="none"
              keyboardType="email-address"
              value={form.clientEmail}
              onChangeText={(t) => set('clientEmail', t)}
              error={errors.clientEmail}
            />
          </View>
        </View>
        <View style={styles.row2}>
          <View style={{ flex: 1 }}>
            <TextField
              label="ת.ז. / ח.פ (לא חובה)"
              ltr
              keyboardType="number-pad"
              value={form.clientIdNumber}
              onChangeText={(t) => set('clientIdNumber', t)}
              error={errors.clientIdNumber}
              maxLength={20}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label="כתובת (לא חובה)" value={form.clientAddress} onChangeText={(t) => set('clientAddress', t)} error={errors.clientAddress} maxLength={200} />
          </View>
        </View>
      </View>

      {/* Payment */}
      <View style={{ gap: space.sm }}>
        <Text variant="h3">{src.kind === 'receipt' ? 'פרטי התשלום' : 'פרטים'}</Text>
        <TextField
          label="תיאור"
          placeholder={src.kind === 'receipt' ? 'למשל: מקדמה עבור האירוע' : 'למשל: חבילת צילום מלאה'}
          value={form.description}
          onChangeText={(t) => set('description', t)}
          error={errors.description}
          multiline
          maxLength={500}
        />
        <TextField
          label={src.kind === 'receipt' ? 'סכום שהתקבל (₪)' : 'סכום (₪)'}
          ltr
          keyboardType="decimal-pad"
          value={form.amount}
          onChangeText={(t) => set('amount', t)}
          error={errors.amount}
        />
        {src.kind === 'receipt' ? (
          <View style={{ gap: space.xs }}>
            <Text variant="caption" color={colors.inkSoft}>
              אמצעי תשלום
            </Text>
            <PaymentMethodChips value={form.paymentMethod} onChange={(m) => set('paymentMethod', m)} />
          </View>
        ) : null}
      </View>

      <View style={styles.note}>
        <Feather name={p.autoSend ? 'send' : 'info'} size={14} color={colors.ink} />
        <Text variant="caption" color={colors.inkSoft} style={{ flex: 1 }}>
          {p.autoSend === 'accountant'
            ? 'בשמירה נשלח עותק PDF לרואה החשבון, ועותק גם למייל שלכם.'
            : p.autoSend === 'vendor'
              ? 'בשמירה נשלח עותק PDF למייל שלכם.'
              : 'המסמך יישמר ב"המסמכים שלי". אפשר לשתף אותו כקובץ PDF מיד אחרי השמירה.'}
        </Text>
        {p.autoSend !== 'accountant' ? (
          <Pressable onPress={() => router.push('/vendor/settings' as Href)} hitSlop={8}>
            <Text variant="caption" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
              רואה חשבון
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.footer}>
        <Button label="מחיקת הטיוטה" variant="ghost" style={{ flex: 1 }} onPress={discard} />
        <Button label="שמירה" icon="check" style={{ flex: 2 }} loading={save.isPending} disabled={Boolean(existing)} onPress={submit} />
      </View>

      <ClientPicker
        visible={picker}
        onClose={() => setPicker(false)}
        onPick={(leadId) => {
          setPicker(false);
          if (leadId === src.leadId) return;
          why.current = 'client';
          setSrc((s) => ({ ...s, leadId, paymentId: null, deposit: null }));
        }}
        selected={src.leadId}
      />
    </Screen>
  );
}

/** Choose the client from the CRM (fills name, contact, address and the deal's details). */
function ClientPicker({ visible, onClose, onPick, selected }: { visible: boolean; onClose: () => void; onPick: (id: string | null) => void; selected: string | null }) {
  const q = useApiQuery<LeadsDTO>(keys.leads, '/api/leads', { enabled: visible });
  const [search, setSearch] = useState('');
  const term = search.trim();
  const items = (q.data?.items ?? []).filter((l) => l.status !== 'lost' && (!term || l.clientName.includes(term))).slice(0, 40);
  return (
    <Sheet visible={visible} onClose={onClose} eyebrow="הלקוחות שלי" title="בחירת לקוח">
      <TextField label="חיפוש" placeholder="שם הלקוח" value={search} onChangeText={setSearch} />
      {q.isPending ? (
        <Loading />
      ) : items.length ? (
        <View>
          {items.map((l) => (
            <ListRow
              key={l.id}
              icon={l.id === selected ? 'check-circle' : 'user'}
              label={l.clientName}
              hint={[LEAD_STATUS_LABELS[l.status], l.eventDate ? `אירוע ${formatDayDots(l.eventDate)}` : null].filter(Boolean).join(' · ')}
              onPress={() => onPick(l.id)}
            />
          ))}
        </View>
      ) : (
        <Text variant="bodySmall" color={colors.inkMuted} style={{ paddingVertical: space.md }}>
          {term ? 'לא נמצא לקוח בשם הזה.' : 'עוד אין לקוחות בכרטיסייה. אפשר למלא את הפרטים ידנית.'}
        </Text>
      )}
      {selected ? <Button label="בלי שיוך ללקוח" variant="ghost" onPress={() => onPick(null)} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  numberCard: { borderRadius: radius.lg, flexDirection: 'row', alignItems: 'flex-end', gap: space.md, padding: space.md, backgroundColor: colors.offWhite },
  number: { fontFamily: fonts.display, fontSize: 30, lineHeight: 38, color: colors.ink },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row2: { flexDirection: 'row', gap: space.md },
  warn: { borderRadius: radius.md, flexDirection: 'row', gap: space.sm, padding: space.md, backgroundColor: colors.accentSoft },
  note: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.offWhite },
  footer: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
});
