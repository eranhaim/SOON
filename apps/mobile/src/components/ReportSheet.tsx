import { useState } from 'react';
import { View } from 'react-native';

import { REPORT_REASONS, type ReportKind, type ReportReason } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { colors, space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { TextField } from './TextField';
import { Chip, ChipGroup } from './ui';

export type ReportTarget = { kind: ReportKind; id: string };

const TITLES: Record<ReportKind, string> = {
  vendor_chat: 'דיווח על השיחה',
  couple_chat: 'דיווח על השיחה',
  review: 'דיווח על הביקורת',
  vendor: 'דיווח על העסק',
  couple: 'דיווח על הזוג',
};

const REASONS = Object.entries(REPORT_REASONS) as [ReportReason, string][];

/**
 * "Report" for anything other users wrote (chats, reviews, business pages, community profiles).
 * The SOON team gets the report by email with a copy of the content, and handles it within 24 hours.
 */
export function ReportSheet({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);

  function close() {
    setReason(null);
    setDetails('');
    onClose();
  }

  async function submit() {
    if (!target || !reason || busy) return;
    setBusy(true);
    try {
      await api('/api/reports', {
        method: 'POST',
        json: { kind: target.kind, targetId: target.id, reason, details: details.trim() || undefined },
      });
      close();
      notify('הדיווח נשלח', 'תודה. הצוות שלנו יבדוק אותו תוך 24 שעות.');
    } catch (e) {
      notify('שליחת הדיווח נכשלה', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={Boolean(target)}
      onClose={close}
      eyebrow="דיווח"
      title={target ? TITLES[target.kind] : undefined}
      footer={
        <Button label="שליחת הדיווח" icon="flag" loading={busy} disabled={!reason} onPress={submit} style={{ flex: 1 }} />
      }>
      <Text variant="bodySmall" color={colors.inkSoft}>
        הצד השני לא יודע מי דיווח. הצוות של SOON בודק כל דיווח תוך 24 שעות, ומסיר תוכן או חוסם משתמשים לפי הצורך.
      </Text>
      <View style={{ gap: space.sm }}>
        <Text variant="label">מה הבעיה?</Text>
        <ChipGroup>
          {REASONS.map(([key, label]) => (
            <Chip key={key} label={label} selected={reason === key} onPress={() => setReason(key)} />
          ))}
        </ChipGroup>
      </View>
      <TextField
        label="פרטים נוספים (לא חובה)"
        value={details}
        onChangeText={setDetails}
        multiline
        maxLength={1000}
        style={{ minHeight: 90, textAlignVertical: 'top' }}
      />
    </Sheet>
  );
}
