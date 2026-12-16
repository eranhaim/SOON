import Feather from '@expo/vector-icons/Feather';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { agorotToShekelsInput, shekelsToAgorot, todayIso, type LeadDetailDTO } from '@soon/shared';

import { errorMessage } from '@/lib/api';
import { formatDayDots } from '@/lib/dates';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { Button } from '../Button';
import { DateField } from '../DateField';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { FirstMessage } from './FindCoupleSheet';
import { useLeadUpdate } from './useLeadUpdate';

/**
 * Edit event and contact details. Names / email of a registered couple come from their profile.
 * Mount it only while open, so it starts from the current values.
 */
export function LeadEditSheet({ lead: l, visible, onClose }: { lead: LeadDetailDTO; visible: boolean; onClose: () => void }) {
  const update = useLeadUpdate(l.id);
  const registered = !!l.weddingId;
  const [name, setName] = useState(l.clientName);
  const [phone, setPhone] = useState(l.clientPhone ?? '');
  const [email, setEmail] = useState(l.clientEmail ?? '');
  const [date, setDate] = useState<string | null>(l.eventDate);
  const [location, setLocation] = useState(l.location ?? '');
  const [address, setAddress] = useState(l.clientAddress ?? '');
  const [idNumber, setIdNumber] = useState(l.clientIdNumber ?? '');
  const [guests, setGuests] = useState(l.guestCount ? String(l.guestCount) : '');
  const [price, setPrice] = useState(agorotToShekelsInput(l.quotedPriceAgorot));
  const [error, setError] = useState<string>();
  const idError = idNumberError(idNumber);

  function save() {
    setError(undefined);
    if (idError) return;
    const guestCount = guests.trim() ? Number(guests.replace(/\D/g, '')) || null : null;
    const json: Record<string, unknown> = {
      clientPhone: phone.trim() || null,
      clientAddress: address.trim() || null,
      clientIdNumber: cleanIdNumber(idNumber) || null,
      eventDate: date,
      location: location.trim() || null,
      guestCount,
      quotedPrice: shekelsToAgorot(price),
    };
    if (!registered) {
      json.clientName = name.trim();
      json.clientEmail = email.trim() || null;
    }
    update.mutate({ path: `/api/leads/${l.id}`, method: 'PATCH', json }, { onSuccess: onClose, onError: (e) => setError(errorMessage(e)) });
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="פרטי הלקוח"
      footer={
        <Button label="שמירה" style={{ flex: 1 }} loading={update.isPending} disabled={!registered && !name.trim()} onPress={save} />
      }>
      {!registered ? <TextField label="שם הלקוח / הזוג" value={name} onChangeText={setName} /> : null}
      <TextField
        label={registered ? 'טלפון (אם הזוג נתן לך)' : 'טלפון'}
        ltr
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />
      {!registered ? <TextField label="אימייל" ltr keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} /> : null}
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
      <DateField label="תאריך האירוע" value={date} onChange={setDate} clearable />
      <TextField label="מקום האירוע" value={location} onChangeText={setLocation} />
      <TextField label="הצעת מחיר (₪)" ltr keyboardType="number-pad" value={price} onChangeText={setPrice} error={error} />
      <MoreDetails initiallyOpen={!!l.guestCount}>
        <TextField label="מספר מוזמנים (לא חובה)" ltr keyboardType="number-pad" value={guests} onChangeText={setGuests} />
      </MoreDetails>
    </Sheet>
  );
}

/** ת"ז / ח"פ without spaces and dashes. */
export function cleanIdNumber(v: string) {
  return v.replace(/[\s-]/g, '');
}

/** Digits only, up to 9 (empty is fine). */
export function idNumberError(v: string): string | undefined {
  const d = cleanIdNumber(v);
  return d && !/^\d{1,9}$/.test(d) ? 'ספרות בלבד, עד 9' : undefined;
}

/** "More details": rarely needed fields, folded away until asked for. */
export function MoreDetails({ children, initiallyOpen = false }: { children: ReactNode; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <View style={styles.more}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.moreHead, pressed && { opacity: 0.6 }]}>
        <Text variant="bodySmall" color={colors.inkSoft} style={{ fontFamily: fonts.bodyMedium, flex: 1 }}>
          פרטים נוספים
        </Text>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.inkMuted} />
      </Pressable>
      {open ? <View style={{ gap: space.md }}>{children}</View> : null}
    </View>
  );
}

/**
 * Notes: "add" puts a dated line on top of the existing notes; "edit" changes the whole text.
 * Mount it only while open (it starts from the notes at that moment).
 */
export function NoteSheet({
  lead: l,
  mode,
  onClose,
}: {
  lead: LeadDetailDTO;
  mode: 'add' | 'edit' | null;
  onClose: () => void;
}) {
  const update = useLeadUpdate(l.id);
  const [text, setText] = useState(mode === 'edit' ? (l.notes ?? '') : '');
  const [error, setError] = useState<string>();

  function save() {
    const t = text.trim();
    const notes = mode === 'add' ? [`${formatDayDots(todayIso()).slice(0, 5)}: ${t}`, l.notes].filter(Boolean).join('\n') : t || null;
    update.mutate(
      { path: `/api/leads/${l.id}`, method: 'PATCH', json: { notes } },
      { onSuccess: onClose, onError: (e) => setError(errorMessage(e)) },
    );
  }

  return (
    <Sheet
      visible={mode != null}
      onClose={onClose}
      title={mode === 'edit' ? 'עריכת הערות' : 'הערה חדשה'}
      footer={
        <Button label="שמירה" style={{ flex: 1 }} loading={update.isPending} disabled={mode === 'add' && !text.trim()} onPress={save} />
      }>
      <TextField
        label={mode === 'edit' ? 'הערות' : 'מה חשוב לזכור'}
        multiline
        autoFocus
        value={text}
        onChangeText={setText}
        maxLength={4000}
        style={{ minHeight: 140, textAlignVertical: 'top' }}
        error={error}
      />
      {mode === 'add' ? (
        <Text variant="caption" color={colors.inkMuted}>
          ההערה נשמרת עם התאריך של היום, מעל ההערות הקודמות.
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  more: { gap: space.md, borderTopWidth: hairline, borderTopColor: colors.line, paddingTop: space.sm },
  moreHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
});

/** First message to a registered couple who has no thread with the vendor yet. */
export function FirstMessageSheet({ weddingId, visible, onClose }: { weddingId: string; visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="הודעה לזוג">
      <FirstMessage weddingId={weddingId} onSent={onClose} />
    </Sheet>
  );
}
