import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ChatBlock } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { colors, radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { ReportSheet, type ReportTarget } from './ReportSheet';
import { Text } from './Text';

type ChatKind = 'vendor_chat' | 'couple_chat';

const blockPath = (kind: ChatKind, id: string) =>
  kind === 'vendor_chat' ? `/api/conversations/${id}/block` : `/api/couple-chats/${id}/block`;

/**
 * The chat's ⋯ menu (opened from the header): report the chat, block the other side.
 * Inline under the header, so the report sheet and the confirm dialog never stack on another modal.
 */
export function ChatSafetyMenu({
  open,
  onClose,
  kind,
  chatId,
  blocked,
  otherName,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  kind: ChatKind;
  chatId: string;
  blocked: ChatBlock;
  otherName: string;
  onChanged: () => void;
}) {
  const [report, setReport] = useState<ReportTarget | null>(null);

  async function block() {
    onClose();
    const ok = await confirm(
      `לחסום את ${otherName}?`,
      'הם לא יוכלו לשלוח לכם הודעות או לפנות אליכם שוב. אפשר לבטל את החסימה מתוך השיחה.',
      'חסימה',
    );
    if (!ok) return;
    try {
      await api(blockPath(kind, chatId), { method: 'PUT', json: { blocked: true } });
      onChanged();
      notify('השיחה נחסמה', 'רוצים לדווח לנו גם על התוכן? בחרו "דיווח על השיחה".');
    } catch (e) {
      notify('החסימה נכשלה', errorMessage(e));
    }
  }

  return (
    <>
      {open ? (
        <View style={styles.menu}>
          <Button
            size="sm"
            variant="outline"
            icon="flag"
            label="דיווח על השיחה"
            onPress={() => {
              onClose();
              setReport({ kind, id: chatId });
            }}
          />
          {blocked ? null : <Button size="sm" variant="outline" icon="slash" label="חסימה" onPress={block} />}
        </View>
      ) : null}
      <ReportSheet target={report} onClose={() => setReport(null)} />
    </>
  );
}

/** Shown instead of the message box when the chat is blocked. */
export function ChatBlockedNotice({
  kind,
  chatId,
  blocked,
  onChanged,
}: {
  kind: ChatKind;
  chatId: string;
  blocked: Exclude<ChatBlock, null>;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function unblock() {
    setBusy(true);
    try {
      await api(blockPath(kind, chatId), { method: 'PUT', json: { blocked: false } });
      onChanged();
    } catch (e) {
      notify('ביטול החסימה נכשל', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.notice} accessibilityRole="text">
      <Feather name="slash" size={16} color={colors.inkSoft} />
      <Text variant="bodySmall" color={colors.inkSoft} style={{ flex: 1 }}>
        {blocked === 'me' ? 'חסמתם את השיחה. הצד השני לא יכול לכתוב לכם.' : 'השיחה סגורה. אי אפשר לשלוח בה הודעות.'}
      </Text>
      {blocked === 'me' ? <Button size="sm" variant="soft" label="ביטול החסימה" loading={busy} onPress={unblock} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  menu: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    margin: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
    borderRadius: radius.md,
    backgroundColor: colors.offWhite,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
});
