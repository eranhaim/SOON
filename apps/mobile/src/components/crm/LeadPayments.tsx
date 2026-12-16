import Feather from '@expo/vector-icons/Feather';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  agorotToShekelsInput,
  formatAgorot,
  isoDateOf,
  shekelsToAgorot,
  todayIso,
  type LeadDetailDTO,
  type LeadPaymentDTO,
  type PaymentMethod,
} from '@soon/shared';

import { errorMessage } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { formatDate, formatDay } from '@/lib/dates';
import { keys, useApiMutation } from '@/lib/query';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { Button } from '../Button';
import { DateField } from '../DateField';
import { ProgressBar } from '../Progress';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { Chip, ChipGroup } from '../ui';
import { LeadSection } from './LeadSection';
import { newReceiptHref, offerReceipt, PaymentMethodChips, paymentMethodLabel } from './receipts';

/** What the couple paid: a deposit or a (further) payment. */
const PAYMENT_TITLES = ['מקדמה', 'תשלום'];

type PayDraft = {
  id?: string;
  title: string;
  amount: string;
  paidOn: string | null;
  method: PaymentMethod | null;
  note: string;
  /** Was paid before this edit (so "issue a receipt?" is asked only when it becomes paid). */
  wasPaid: boolean;
  hasReceipt: boolean;
};

/**
 * Payments of one client: quote, what was paid, each payment, and reporting a payment the
 * client made (for a couple in SOON it also shows in their budget).
 */
export function LeadPaymentsSection({ lead: l }: { lead: LeadDetailDTO }) {
  const savePay = useApiMutation<LeadDetailDTO & { paymentId?: string }>({
    setData: keys.lead(l.id),
    invalidate: [keys.leads, keys.dashboard, keys.calendar, keys.financeAll],
  });
  const [pay, setPay] = useState<PayDraft | null>(null);
  const [error, setError] = useState<string>();
  const paid = l.payments.filter((p) => p.paidAt).reduce((a, p) => a + p.amountAgorot, 0);
  const total = l.quotedPriceAgorot ?? 0;

  const editPay = (p?: LeadPaymentDTO) => {
    setError(undefined);
    setPay(
      p
        ? {
            id: p.id,
            title: p.title,
            amount: agorotToShekelsInput(p.amountAgorot),
            paidOn: p.paidAt ? isoDateOf(p.paidAt) : null,
            method: p.method,
            note: p.note ?? '',
            wasPaid: Boolean(p.paidAt),
            hasReceipt: Boolean(p.receipt),
          }
        : {
            title: l.payments.some((x) => x.paidAt) ? PAYMENT_TITLES[1]! : PAYMENT_TITLES[0]!,
            amount: '',
            paidOn: todayIso(),
            method: null,
            note: '',
            wasPaid: false,
            hasReceipt: false,
          },
    );
  };

  async function runPay(input: Parameters<typeof savePay.mutateAsync>[0]) {
    setError(undefined);
    try {
      const res = await savePay.mutateAsync(input);
      setPay(null);
      return res;
    } catch (err) {
      setError(errorMessage(err));
      return null;
    }
  }

  return (
    <LeadSection title="תשלומים">
      {total || l.payments.length ? (
        <>
          <View style={styles.money}>
            <Figure label="הצעת מחיר" value={total ? formatAgorot(total) : 'לא נקבעה'} />
            <Figure label="שולם" value={formatAgorot(paid)} color={paid ? colors.success : colors.inkMuted} />
            {total ? <Figure label="יתרה" value={formatAgorot(Math.max(0, total - paid))} /> : null}
          </View>
          {total ? <ProgressBar value={Math.min(1, paid / total)} color={colors.success} /> : null}
        </>
      ) : (
        <Text variant="bodySmall" color={colors.inkMuted}>
          עוד אין הצעת מחיר או תשלומים ללקוח הזה.
        </Text>
      )}
      {l.payments.length ? (
        <View>
          {l.payments.map((p, i) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`עריכת ${p.title}`}
              onPress={() => editPay(p)}
              style={({ pressed }) => [styles.payment, i === l.payments.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.6 }]}>
              <Feather name={p.paidAt ? 'check-circle' : 'circle'} size={16} color={p.paidAt ? colors.success : colors.stoneDeep} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="bodySmall">{p.title}</Text>
                <Text variant="caption" color={colors.inkMuted}>
                  {[
                    p.paidAt ? `שולם ב־${formatDate(p.paidAt)}` : p.dueDate ? `לתשלום עד ${formatDay(p.dueDate)}` : 'טרם שולם',
                    paymentMethodLabel(p.method),
                    p.note,
                  ]
                    .filter(Boolean)
                    .join('  ·  ')}
                </Text>
                {p.paidAt ? <ReceiptLink payment={p} leadId={l.id} /> : null}
              </View>
              <Text variant="bodySmall" color={p.paidAt ? colors.inkSoft : colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
                {formatAgorot(p.amountAgorot)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Button label="דיווח על תשלום מהלקוח" icon="plus" variant="outline" size="sm" onPress={() => editPay()} />
      {l.weddingId ? (
        <Text variant="caption" color={colors.inkMuted}>
          הזוג רשום ב־SOON: כל תשלום שתדווחו יופיע אצלם בתקציב, בשורה של העסק שלכם.
        </Text>
      ) : null}

      <Sheet
        visible={pay != null}
        onClose={() => setPay(null)}
        eyebrow={l.clientName}
        title={pay?.id ? 'עריכת תשלום' : 'דיווח על תשלום'}
        footer={
          <>
            {pay?.id ? (
              <Button
                variant="ghost"
                label="מחיקה"
                style={{ flex: 1 }}
                onPress={async () => {
                  if (await confirm('מחיקת תשלום', `${pay.title} · ₪${pay.amount}`, 'מחיקה')) {
                    await runPay({ path: `/api/leads/${l.id}/payments/${pay.id}`, method: 'DELETE' });
                  }
                }}
              />
            ) : null}
            <Button
              label="שמירה"
              loading={savePay.isPending}
              style={{ flex: 2 }}
              onPress={() => {
                const amount = shekelsToAgorot(pay?.amount ?? '');
                if (!pay?.title.trim() || !amount) return setError('נא למלא סכום');
                const json = { title: pay.title, amount, paidOn: pay.paidOn, method: pay.method, note: pay.note.trim() || null };
                const draft = pay;
                void runPay(
                  draft.id
                    ? { path: `/api/leads/${l.id}/payments/${draft.id}`, method: 'PATCH', json }
                    : { path: `/api/leads/${l.id}/payments`, json },
                ).then((res) => {
                  // Just became paid and has no receipt yet: offer to issue one now.
                  const id = draft.id ?? res?.paymentId;
                  if (res && id && draft.paidOn && !draft.wasPaid && !draft.hasReceipt) void offerReceipt(l.id, id);
                });
              }}
            />
          </>
        }>
        {pay ? (
          <>
            <ChipGroup>
              {[...PAYMENT_TITLES, ...(PAYMENT_TITLES.includes(pay.title) ? [] : [pay.title])].map((t) => (
                <Chip key={t} label={t} selected={pay.title === t} onPress={() => setPay({ ...pay, title: t })} />
              ))}
            </ChipGroup>
            <TextField label="סכום ששולם (₪)" ltr keyboardType="number-pad" value={pay.amount} onChangeText={(amount) => setPay({ ...pay, amount })} />
            <DateField label="תאריך התשלום" value={pay.paidOn} onChange={(paidOn) => setPay({ ...pay, paidOn })} clearable />
            {!pay.paidOn ? (
              <Text variant="caption" color={colors.inkMuted}>
                בלי תאריך התשלום נשמר כ״טרם שולם״ ולא נספר כהכנסה.
              </Text>
            ) : null}
            <View style={{ gap: space.xs }}>
              <Text variant="caption" color={colors.inkSoft}>
                איך שילמו?
              </Text>
              <PaymentMethodChips value={pay.method} onChange={(method) => setPay({ ...pay, method })} />
            </View>
            <TextField label="הערה (לא חובה)" value={pay.note} onChangeText={(note) => setPay({ ...pay, note })} multiline />
            {l.weddingId ? (
              <Text variant="caption" color={colors.inkMuted}>
                הזוג יראו את התשלום בתקציב שלהם, עם ציון שדיווחתם עליו.
              </Text>
            ) : null}
            {error ? (
              <Text variant="bodySmall" color={colors.danger}>
                {error}
              </Text>
            ) : null}
          </>
        ) : null}
      </Sheet>
    </LeadSection>
  );
}

/** "Receipt no. N" (opens it) or "Issue a receipt" for a paid payment. */
function ReceiptLink({ payment: p, leadId }: { payment: LeadPaymentDTO; leadId: string }) {
  const has = p.receipt != null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={has ? `קבלה מס' ${p.receipt!.number}` : `הוצאת קבלה על ${p.title}`}
      hitSlop={8}
      onPress={() => router.push(has ? (`/vendor/document/${p.receipt!.id}` as Href) : newReceiptHref({ leadId, paymentId: p.id }))}
      style={({ pressed }) => [styles.receipt, has ? styles.receiptDone : styles.receiptTodo, pressed && { opacity: 0.6 }]}>
      <Feather name={has ? 'file-text' : 'plus'} size={12} color={has ? colors.success : colors.accent} />
      <Text variant="caption" color={has ? colors.success : colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
        {has ? `קבלה מס' ${p.receipt!.number}` : 'הוצאת קבלה'}
      </Text>
    </Pressable>
  );
}

function Figure({ label, value, color = colors.ink }: { label: string; value: string; color?: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="caption" color={colors.inkSoft}>
        {label}
      </Text>
      <Text style={[styles.figure, { color }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  money: { flexDirection: 'row', gap: space.md },
  figure: { fontFamily: fonts.bodyMedium, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'] },
  payment: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, borderBottomWidth: hairline, borderBottomColor: colors.line },
  receipt: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: 999,
  },
  receiptTodo: { backgroundColor: colors.accentSoft },
  receiptDone: { backgroundColor: colors.successSoft },
});
