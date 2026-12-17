import Feather from '@expo/vector-icons/Feather';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View, type ScrollView as ScrollViewType } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { formatAgorot, LEAD_STATUS_LABELS, type ConversationDetail } from '@soon/shared';

import { useChromeEdges } from '@/components/AppChrome';
import { Button } from '@/components/Button';
import { ChatBlockedNotice, ChatSafetyMenu } from '@/components/ChatSafety';

import { PressableScale } from '@/components/motion';
import { Loading } from '@/components/Screen';
import { Text } from '@/components/Text';
import { api, errorMessage } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { formatDay, formatTime } from '@/lib/dates';
import { keys, useApiQuery } from '@/lib/query';
import { openWhatsApp } from '@/lib/whatsapp';
import { IconButton } from '@/components/ui';
import { colors, fonts, radius, shadow, space, textStart } from '@/theme/tokens';

/** One conversation (spec §8). Polls every few seconds, so both sides see new messages live. */
export default function Thread() {
  // The app bars (AppChrome) already hold the safe areas when they are shown.
  const chromeEdges = useChromeEdges(['top', 'bottom']);
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useApiQuery<ConversationDetail>(keys.conversation(id), `/api/conversations/${id}`, { refetchInterval: 3000 });
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [addingLead, setAddingLead] = useState(false);
  const [menu, setMenu] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollViewType>>(null);
  const count = q.data?.messages.length ?? 0;

  useEffect(() => {
    const t = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [count]);

  // Opening the thread marks it read on the server: refresh the red counters.
  const loaded = Boolean(q.data);
  useEffect(() => {
    if (!loaded) return;
    void qc.invalidateQueries({ queryKey: keys.unread });
    void qc.invalidateQueries({ queryKey: keys.conversations });
  }, [loaded, count, qc]);

  if (q.isPending || !q.data) return <Loading />;
  const d = q.data;
  const title = d.viewerSide === 'couple' ? d.conversation.vendor.businessName : d.conversation.couple.names;
  const ctx = [
    d.context.eventDate ? formatDay(d.context.eventDate) : null,
    d.context.guestCount ? `${d.context.guestCount} מוזמנים` : null,
    d.context.venueName,
    d.context.quotedPriceAgorot ? `הצעה: ${formatAgorot(d.context.quotedPriceAgorot)}` : null,
  ].filter(Boolean);

  async function addLead() {
    setAddingLead(true);
    try {
      const { leadId } = await api<{ leadId: string }>(`/api/conversations/${id}/lead`, { method: 'POST' });
      await Promise.all([qc.invalidateQueries({ queryKey: keys.conversation(id) }), qc.invalidateQueries({ queryKey: keys.leads })]);
      router.push({ pathname: '/vendor/lead/[id]', params: { id: leadId } });
    } finally {
      setAddingLead(false);
    }
  }

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api(`/api/conversations/${id}/messages`, { method: 'POST', json: { body } });
      setText('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.conversation(id) }),
        qc.invalidateQueries({ queryKey: keys.conversations }),
      ]);
    } catch (e) {
      notify('ההודעה לא נשלחה', errorMessage(e));
      void qc.invalidateQueries({ queryKey: keys.conversation(id) });
    } finally {
      setSending(false);
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={chromeEdges}>
      <View style={styles.header}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="חזרה"
          scaleTo={0.9}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/messages' as Href))}
          style={styles.back}>
          <Feather name="chevron-right" size={22} color={colors.ink} />
        </PressableScale>
        <View style={styles.avatar}>
          <Text color={colors.accent} style={{ fontFamily: fonts.display, fontSize: 18 }}>
            {title.trim().charAt(0)}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="h3" numberOfLines={1}>
            {title}
          </Text>
          <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
            {d.viewerSide === 'couple' ? d.conversation.vendor.categoryLabel : 'זוג'}
          </Text>
        </View>
        {d.otherPhone && !d.blocked ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="מעבר לוואטסאפ"
            scaleTo={0.92}
            onPress={async () => {
              if (!(await openWhatsApp(d.otherPhone!))) notify('מספר לא תקין', 'לא הצלחנו לפתוח את וואטסאפ עם המספר הזה.');
            }}
            style={styles.whatsapp}>
            <FontAwesome name="whatsapp" size={18} color="#FFFFFF" />
            <Text variant="caption" color="#FFFFFF" style={{ fontFamily: fonts.bodyMedium }}>
              וואטסאפ
            </Text>
          </PressableScale>
        ) : null}
        <IconButton icon="more-vertical" label="אפשרויות השיחה" onPress={() => setMenu((v) => !v)} />
      </View>

      <ChatSafetyMenu
        open={menu}
        onClose={() => setMenu(false)}
        kind="vendor_chat"
        chatId={id}
        blocked={d.blocked}
        otherName={title}
        onChanged={() => void qc.invalidateQueries({ queryKey: keys.conversation(id) })}
      />

      {ctx.length ? (
        <View style={styles.context}>
          <Feather name="info" size={13} color={colors.gold} />
          <Text variant="caption" color={colors.inkSoft} numberOfLines={1} style={{ flex: 1 }}>
            {ctx.join(' · ')}
          </Text>
        </View>
      ) : null}

      {d.viewerSide === 'vendor' ? (
        d.conversation.leadId ? (
          <PressableScale
            onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: d.conversation.leadId! } })}
            style={styles.crm}>
            <Feather name="user-check" size={14} color={colors.ink} />
            <Text variant="caption" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
              {`ברשימת הלקוחות${d.conversation.leadStatus ? ` · ${LEAD_STATUS_LABELS[d.conversation.leadStatus]}` : ''}`}
            </Text>
            <Text variant="caption">לכרטיס הלקוח ←</Text>
          </PressableScale>
        ) : (
          <View style={styles.crm}>
            <Feather name="user-plus" size={14} color={colors.ink} />
            <Text variant="caption" style={{ flex: 1 }}>
              השיחה עוד לא ברשימת הלקוחות
            </Text>
            <Button label="הוספה כלקוח" size="sm" loading={addingLead} onPress={addLead} />
          </View>
        )
      ) : null}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroll} contentContainerStyle={styles.messages} showsVerticalScrollIndicator={false}>
          {d.messages.map((m) =>
            m.system ? (
              // Automatic notice (e.g. the couple changed the wedding date): a quiet line, not a bubble.
              <View key={m.id} style={styles.systemRow} accessibilityRole="text">
                <Feather name="info" size={13} color={colors.inkSoft} />
                <Text variant="caption" color={colors.inkSoft} align="center" style={{ flexShrink: 1 }}>
                  {`${m.body ?? ''} · ${formatTime(m.createdAt)}`}
                </Text>
              </View>
            ) : (
            <View key={m.id} style={[styles.bubbleRow, m.mine ? styles.rowMine : styles.rowTheirs]}>
              <View style={[styles.bubble, m.mine ? styles.mine : styles.theirs]}>
                <Text variant="body" color={m.mine ? colors.inverse : colors.ink}>
                  {m.body ?? 'קובץ מצורף'}
                </Text>
                {m.contract ? (
                  <PressableScale
                    accessibilityRole="button"
                    testID="chat-contract-card"
                    onPress={() =>
                      router.push(
                        (d.viewerSide === 'vendor' ? `/vendor/contracts/${m.contract!.id}` : m.contract!.token ? `/sign/${m.contract!.token}` : '/couple/planning/contracts') as Href,
                      )
                    }
                    style={styles.contractCard}>
                    <Feather name="file-text" size={18} color={colors.accent} />
                    <View style={{ flex: 1 }}>
                      <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }} numberOfLines={1}>
                        {m.contract.title}
                      </Text>
                      <Text variant="caption" color={colors.inkSoft}>
                        {m.contract.status === 'signed'
                          ? 'נחתם ✓'
                          : m.contract.status === 'sent'
                            ? d.viewerSide === 'vendor'
                              ? 'ממתין לחתימה'
                              : 'לקריאה וחתימה ←'
                            : m.contract.status === 'cancelled'
                              ? 'בוטל'
                              : 'בעדכון אצל הספק'}
                      </Text>
                    </View>
                  </PressableScale>
                ) : null}
                <Text variant="caption" color={m.mine ? 'rgba(255,255,255,0.7)' : colors.inkMuted} style={{ fontSize: 10 }}>
                  {formatTime(m.createdAt)}
                  {m.mine && d.otherReadAt && d.otherReadAt >= m.createdAt ? ' · נקרא' : ''}
                </Text>
              </View>
            </View>
            ),
          )}
        </ScrollView>

        {d.blocked ? (
          <ChatBlockedNotice
            kind="vendor_chat"
            chatId={id}
            blocked={d.blocked}
            onChanged={() => void qc.invalidateQueries({ queryKey: keys.conversation(id) })}
          />
        ) : (
        <View style={styles.composer}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="כתבו הודעה…"
            placeholderTextColor={colors.inkMuted}
            multiline
            onSubmitEditing={send}
            style={[styles.input, { textAlign: textStart }, { outlineStyle: 'none' } as object]}
            accessibilityLabel="הודעה"
          />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="שליחה"
            disabled={!text.trim() || sending}
            onPress={send}
            scaleTo={0.9}
            style={[styles.send, (!text.trim() || sending) && { opacity: 0.4 }]}>
            {/* RTL: "send" points left */}
            <Feather name="send" size={18} color={colors.inverse} style={{ transform: [{ scaleX: -1 }] }} />
          </PressableScale>
        </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  contractCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: 6,
    padding: space.sm + 2,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    minWidth: 220,
  },
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  back: { width: 40, height: 40, borderRadius: radius.round, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', ...shadow.sm },
  whatsapp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: '#25D366',
  },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  context: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: space.lg,
    paddingHorizontal: space.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.goldSoft,
  },
  messages: { padding: space.lg, gap: space.sm, maxWidth: 720, width: '100%', alignSelf: 'center' },
  bubbleRow: { flexDirection: 'row' },
  systemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    maxWidth: '90%',
    marginVertical: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.offWhite,
  },
  // RTL: my messages sit at the start (right) side.
  rowMine: { justifyContent: 'flex-start' },
  rowTheirs: { justifyContent: 'flex-end' },
  bubble: { maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, gap: 2 },
  mine: { backgroundColor: colors.accent, borderBottomRightRadius: 6 },
  theirs: { backgroundColor: colors.surface, borderBottomLeftRadius: 6, ...shadow.sm },
  crm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginTop: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 8,
    backgroundColor: colors.offWhite,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 120,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    fontFamily: fonts.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
    ...shadow.sm,
  },
  send: { width: 48, height: 48, borderRadius: radius.round, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', ...shadow.accent },
});
