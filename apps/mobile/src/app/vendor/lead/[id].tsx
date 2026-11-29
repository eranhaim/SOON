import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  agorotToShekelsInput,
  formatAgorot,
  isoDateOf,
  LEAD_PIPELINE,
  LEAD_STATUS_LABELS,
  shekelsToAgorot,
  todayIso,
  type LeadDetailDTO,
  type LeadPaymentDTO,
  type LeadStatus,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { DateField } from '@/components/DateField';
import { ProgressBar } from '@/components/Progress';
import { Loading, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { Card, Chip, ChipGroup, Divider, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { formatDate, formatDateTime, formatDay } from '@/lib/dates';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

const SIDE_EXITS: LeadStatus[] = ['pending', 'lost', 'cancelled'];
/** What the couple paid: a deposit or a (further) payment. */
const PAYMENT_TITLES = ['מקדמה', 'תשלום'];

type PayDraft = { id?: string; title: string; amount: string; paidOn: string | null; note: string };

/** One client in the CRM (spec §10): stage, event details, payments, next step, chat. */
export default function LeadDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApiQuery<LeadDetailDTO>(keys.lead(id), `/api/leads/${id}`);
  const update = useApiMutation<LeadDetailDTO>({ setData: keys.lead(id), invalidate: [keys.leads, keys.dashboard, keys.calendar] });
  const savePay = useApiMutation<LeadDetailDTO>({ setData: keys.lead(id), invalidate: [keys.dashboard, keys.calendar, keys.financeAll] });
  const [pay, setPay] = useState<PayDraft | null>(null);
  const [error, setError] = useState<string>();

  if (q.isPending || !q.data) return <Loading />;
  const l = q.data;
  const paid = l.payments.filter((p) => p.paidAt).reduce((a, p) => a + p.amountAgorot, 0);
  const total = l.quotedPriceAgorot ?? 0;
  const stageIndex = LEAD_PIPELINE.indexOf(l.status);

  const setStatus = (status: LeadStatus) => update.mutate({ path: `/api/leads/${id}`, method: 'PATCH', json: { status } });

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
    <Screen back backTo="/vendor/leads" title={l.clientName} subtitle={l.source === 'app' ? 'פנייה דרך SOON' : 'ליד שהוזן ידנית'}>
      {/* Stage */}
      <Card>
        <View style={styles.rowBetween}>
          <Text variant="eyebrow" color={colors.gold}>
            שלב
          </Text>
          <Text variant="label" color={colors.accent}>
            {LEAD_STATUS_LABELS[l.status]}
          </Text>
        </View>
        <ProgressBar value={stageIndex >= 0 ? (stageIndex + 1) / LEAD_PIPELINE.length : 0} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
          {[...LEAD_PIPELINE, ...SIDE_EXITS].map((s) => (
            <Chip key={s} label={LEAD_STATUS_LABELS[s]} selected={l.status === s} onPress={() => setStatus(s)} />
          ))}
        </ScrollView>
      </Card>

      {/* Event */}
      <Card>
        <SectionTitle>פרטי האירוע</SectionTitle>
        <Info icon="calendar" label="תאריך" value={l.eventDate ? formatDay(l.eventDate) : 'לא נקבע'} />
        <Info icon="map-pin" label="מקום" value={l.location ?? '—'} />
        <Info icon="users" label="מוזמנים" value={l.guestCount ? String(l.guestCount) : '—'} />
        {l.packageName ? <Info icon="package" label="חבילה" value={l.packageName} /> : null}
        {l.nextAction ? (
          <>
            <Divider />
            <Info icon="clock" label="הצעד הבא" value={`${l.nextAction}${l.nextActionAt ? ` · ${formatDateTime(l.nextActionAt)}` : ''}`} />
          </>
        ) : null}
      </Card>

      {/* Money */}
      <Card>
        <SectionTitle>תשלומים</SectionTitle>
        <View style={styles.money}>
          <View style={{ flex: 1 }}>
            <Text variant="caption" color={colors.inkSoft}>
              הצעת מחיר
            </Text>
            <Text style={styles.moneyNum}>{total ? formatAgorot(total) : '—'}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="caption" color={colors.inkSoft}>
              שולם
            </Text>
            <Text style={[styles.moneyNum, { color: colors.success }]}>{formatAgorot(paid)}</Text>
          </View>
        </View>
        {total ? <ProgressBar value={paid / total} color={colors.success} /> : null}
        {l.payments.map((p) => (
          <Pressable
            key={p.id}
            accessibilityRole="button"
            accessibilityLabel={`עריכת ${p.title}`}
            onPress={() => editPay(p)}
            style={styles.payment}>
            <Feather name={p.paidAt ? 'check-circle' : 'circle'} size={16} color={p.paidAt ? colors.success : colors.stoneDeep} />
            <View style={{ flex: 1 }}>
              <Text variant="bodySmall">{p.title}</Text>
              <Text variant="caption" color={colors.inkMuted}>
                {[p.paidAt ? `שולם ב־${formatDate(p.paidAt)}` : p.dueDate ? `לתשלום עד ${formatDay(p.dueDate)}` : 'טרם שולם', p.note]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
            <Text variant="bodySmall" color={colors.inkSoft}>
              {formatAgorot(p.amountAgorot)}
            </Text>
          </Pressable>
        ))}
        <Button label="דיווח על תשלום מהלקוח" icon="plus" variant="outline" onPress={() => editPay()} />
        {l.weddingId ? (
          <Text variant="caption" color={colors.inkMuted}>
            הזוג רשום ב־SOON: כל תשלום שתדווחו יופיע אצלם בתקציב, בשורה של העסק שלכם.
          </Text>
        ) : null}
      </Card>

      {/* Contact */}
      <Card tone="muted">
        <SectionTitle>יצירת קשר</SectionTitle>
        {l.clientPhone ? <Info icon="phone" label="טלפון" value={l.clientPhone} /> : null}
        {l.clientEmail ? <Info icon="mail" label="אימייל" value={l.clientEmail} /> : null}
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {l.conversationId ? (
            <Button
              label="לשיחה"
              icon="message-circle"
              style={{ flex: 1 }}
              onPress={() => router.push({ pathname: '/messages/[id]', params: { id: l.conversationId! } })}
            />
          ) : null}
          {l.clientPhone ? (
            <Button label="חיוג" icon="phone" variant="outline" style={{ flex: 1 }} onPress={() => Linking.openURL(`tel:${l.clientPhone}`)} />
          ) : null}
        </View>
      </Card>

      {l.notes ? (
        <Card tone="muted">
          <SectionTitle>הערות</SectionTitle>
          <Text variant="bodySmall" color={colors.inkSoft}>
            {l.notes}
          </Text>
        </Card>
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
                    await runPay({ path: `/api/leads/${id}/payments/${pay.id}`, method: 'DELETE' });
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
                  pay.id ? { path: `/api/leads/${id}/payments/${pay.id}`, method: 'PATCH', json } : { path: `/api/leads/${id}/payments`, json },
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
    </Screen>
  );
}

function Info({ icon, label, value }: { icon: 'calendar' | 'map-pin' | 'users' | 'package' | 'clock' | 'phone' | 'mail'; label: string; value: string }) {
  return (
    <View style={styles.info}>
      <View style={styles.infoIcon}>
        <Feather name={icon} size={14} color={colors.gold} />
      </View>
      <Text variant="bodySmall" color={colors.inkSoft} style={{ width: 72 }}>
        {label}
      </Text>
      <Text variant="bodySmall" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  info: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  infoIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' },
  money: { flexDirection: 'row', gap: space.md },
  moneyNum: { fontFamily: fonts.display, fontSize: 24, lineHeight: 32, color: colors.ink },
  payment: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4, borderRadius: radius.sm },
});
