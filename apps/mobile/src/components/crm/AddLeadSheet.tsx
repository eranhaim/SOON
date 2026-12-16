import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  formatAgorot,
  LEAD_PIPELINE,
  LEAD_STATUS_LABELS,
  shekelsToAgorot,
  todayIso,
  type LeadDetailDTO,
  type LeadStatus,
  type PaymentMethod,
} from '@soon/shared';

import { errorMessage } from '@/lib/api';
import { keys, useApiMutation } from '@/lib/query';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { Button } from '../Button';
import { DateField } from '../DateField';
import { Segmented } from '../Segmented';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { Chip, ChipGroup } from '../ui';
import { cleanIdNumber, idNumberError } from './LeadSheets';
import { PaymentMethodChips } from './receipts';

export type CreatedLead = LeadDetailDTO & { depositPaymentId: string | null; suggestCalendar?: boolean; suggestContract?: boolean };

/**
 * A client who isn't in SOON (phone call, Instagram, a referral), with everything a vendor
 * usually knows on the first call: contact and receipt details, the event, where the deal
 * stands, and a deposit already paid. Only the name is required.
 * Mount it only while open, so every new client starts from an empty form.
 */
export function AddLeadSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (lead: CreatedLead) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [location, setLocation] = useState('');
  const [status, setStatus] = useState<LeadStatus>('new');
  const [price, setPrice] = useState('');
  const [paid, setPaid] = useState<'no' | 'yes'>('no');
  const [deposit, setDeposit] = useState('');
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [paidOn, setPaidOn] = useState<string | null>(todayIso());
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string>();
  const create = useApiMutation<CreatedLead>({ invalidate: [keys.leads, keys.dashboard, keys.financeAll, keys.calendar] });

  const idError = idNumberError(idNumber);
  const depositAgorot = shekelsToAgorot(deposit);
  const depositError = paid === 'yes' && tried && !depositAgorot ? 'כמה שילמו?' : undefined;
  const priceAgorot = shekelsToAgorot(price);
  const left = paid === 'yes' && priceAgorot && depositAgorot && priceAgorot > depositAgorot ? priceAgorot - depositAgorot : null;

  function save() {
    setTried(true);
    setError(undefined);
    if (!name.trim() || idError || (paid === 'yes' && !depositAgorot)) return;
    create.mutate(
      {
        path: '/api/leads',
        json: {
          clientName: name.trim(),
          clientPhone: phone.trim() || null,
          clientEmail: email.trim() || null,
          clientAddress: address.trim() || null,
          clientIdNumber: cleanIdNumber(idNumber) || null,
          eventDate: date,
          location: location.trim() || null,
          status,
          quotedPrice: priceAgorot,
          deposit: paid === 'yes' ? { amount: depositAgorot, method, paidOn: paidOn ?? todayIso() } : null,
        },
      },
      {
        onSuccess: (res) => {
          onClose();
          onCreated(res);
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  }

  return (
    <Sheet
      visible
      onClose={onClose}
      eyebrow="מחוץ ל־SOON"
      title="לקוח חדש"
      footer={
        <View style={{ flex: 1, gap: space.xs }}>
          {error ? (
            <Text variant="caption" color={colors.danger} align="center">
              {error}
            </Text>
          ) : null}
          <Button label="שמירת הלקוח" icon="check" style={{ flex: 1 }} loading={create.isPending} onPress={save} />
        </View>
      }>
      <Group title="פרטי הלקוח" first>
        <TextField
          label="שם הלקוח / הזוג"
          value={name}
          onChangeText={setName}
          maxLength={120}
          error={tried && !name.trim() ? 'איך קוראים ללקוח?' : undefined}
        />
        <TextField label="טלפון" ltr keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
        <TextField label="אימייל" ltr keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
        <TextField label="כתובת (לקבלות)" value={address} onChangeText={setAddress} maxLength={200} />
        <TextField
          label='ת"ז / ח"פ (לקבלות)'
          ltr
          keyboardType="number-pad"
          value={idNumber}
          onChangeText={setIdNumber}
          maxLength={11}
          error={idError}
        />
      </Group>

      <Group title="האירוע">
        <DateField label="תאריך האירוע" value={date} onChange={setDate} clearable />
        <TextField label="מקום האירוע" value={location} onChangeText={setLocation} maxLength={200} />
      </Group>

      <Group title="איפה זה עומד">
        <ChipGroup>
          {LEAD_PIPELINE.map((s) => (
            <Chip key={s} label={LEAD_STATUS_LABELS[s]} selected={status === s} onPress={() => setStatus(s)} />
          ))}
        </ChipGroup>
        <TextField label="הצעת מחיר (₪)" ltr keyboardType="number-pad" value={price} onChangeText={setPrice} />
      </Group>

      <Group title="שולמה מקדמה?">
        <Segmented
          options={[
            { key: 'no', label: 'עוד לא' },
            { key: 'yes', label: 'כן, שולמה' },
          ]}
          value={paid}
          onChange={setPaid}
        />
        {paid === 'yes' ? (
          <>
            <TextField label="סכום המקדמה (₪)" ltr keyboardType="number-pad" value={deposit} onChangeText={setDeposit} error={depositError} />
            <View style={{ gap: space.xs }}>
              <Text variant="caption" color={colors.inkSoft}>
                איך שילמו?
              </Text>
              <PaymentMethodChips value={method} onChange={setMethod} />
            </View>
            <DateField label="מתי שילמו" value={paidOn} onChange={setPaidOn} />
            {left ? (
              <Text variant="caption" color={colors.inkSoft}>
                {`נשאר לגבות ${formatAgorot(left)}`}
              </Text>
            ) : null}
          </>
        ) : null}
      </Group>
    </Sheet>
  );
}

function Group({ title, first, children }: { title: string; first?: boolean; children: ReactNode }) {
  return (
    <View style={[styles.group, first && { borderTopWidth: 0, paddingTop: 0 }]}>
      <Text variant="caption" color={colors.gold} style={styles.groupTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md, paddingTop: space.sm, borderTopWidth: hairline, borderTopColor: colors.line },
  groupTitle: { fontFamily: fonts.bodyMedium, letterSpacing: 0.3 },
});
