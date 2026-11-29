import Feather from '@expo/vector-icons/Feather';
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

/** What the couple paid: a deposit or a (further) payment. */
const PAYMENT_TITLES = ['מקדמה', 'תשלום'];

type PayDraft = { id?: string; title: string; amount: string; paidOn: string | null; note: string };

/**
 * Payments of one client: quote, what was paid, each payment, and reporting a payment the
 * client made (for a couple in SOON it also shows in their budget).
 */
export function LeadPaymentsSection({ lead: l }: { lead: LeadDetailDTO }) {
  const savePay = useApiMutation<LeadDetailDTO>({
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
        ? { id: p.id, title: p.title, amount: agorotToShekelsInput(p.amountAgorot), paidOn: p.paidAt ? isoDateOf(p.paidAt) : null, note: p.note ?? '' }
        : { title: PAYMENT_TITLES[0]!, amount: '', paidOn: todayIso(), note: '' },
    );
  };

  async function runPay(input: Parameters<typeof savePay.mutateAsync>[0]) {
    setError(undefined);
    try {
      await savePay.mutateAsync(input);
      setPay(null);
    } catch (err) {
      setError(errorMessage(err));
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
              <View style={{ flex: 1 }}>
                <Text variant="bodySmall">{p.title}</Text>
                <Text variant="caption" color={colors.inkMuted}>
                  {[p.paidAt ? `שולם ב־${formatDate(p.paidAt)}` : p.dueDate ? `לתשלום עד ${formatDay(p.dueDate)}` : 'טרם שולם', p.note]
                    .filter(Boolean)
                    .join('  ·  ')}
                </Text>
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
                const json = { title: pay.title, amount, paidOn: pay.paidOn, note: pay.note.trim() || null };
                void runPay(
                  pay.id ? { path: `/api/leads/${l.id}/payments/${pay.id}`, method: 'PATCH', json } : { path: `/api/leads/${l.id}/payments`, json },
                );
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
});
