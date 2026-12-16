import Feather from '@expo/vector-icons/Feather';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  addDays,
  APP_TIME_ZONE,
  AVAILABILITY_STATUS_LABELS,
  CALENDAR_ENTRY_KIND_LABELS,
  formatAgorot,
  isoDateOf,
  LEAD_PIPELINE,
  LEAD_STATUS_LABELS,
  regionLabel,
  todayIso,
  type LeadDetailDTO,
  type LeadStatus,
} from '@soon/shared';

import { errorMessage } from '@/lib/api';
import { attentionFor, daysUntil, eventDateLine, relativeDays } from '@/lib/crm';
import { formatDateTime, formatDay, formatTime, toInstant } from '@/lib/dates';
import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { DateField } from '../DateField';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { TimeSelect } from '../TimeSelect';
import { ActionTile, callClient, openChat, whatsappClient } from './ContactActions';
import { attentionColor } from './LeadRow';
import { Fact, LeadSection } from './LeadSection';
import { newReceiptHref } from './receipts';
import { useLeadUpdate } from './useLeadUpdate';

const SIDE_EXITS: LeadStatus[] = ['pending', 'lost', 'cancelled'];

/** Message, WhatsApp, call, note: the four things a vendor does most with a client. */
export function LeadActions({
  lead: l,
  onFirstMessage,
  onNote,
}: {
  lead: LeadDetailDTO;
  onFirstMessage: () => void;
  onNote: () => void;
}) {
  const noPhoneHint = l.weddingId ? 'הטלפון של הזוג יוצג אחרי שיכתבו לך' : 'אין טלפון ללקוח הזה';
  const canMessage = !!l.conversationId || !!l.weddingId;
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.actions}>
        {canMessage ? (
          <ActionTile
            label="הודעה"
            icon={<Feather name="message-circle" size={18} color={colors.accent} />}
            onPress={() => (l.conversationId ? openChat(l.conversationId) : onFirstMessage())}
          />
        ) : null}
        <ActionTile
          label="וואטסאפ"
          icon={<FontAwesome name="whatsapp" size={19} color={colors.success} />}
          disabled={!l.phone}
          hint={l.phone ? undefined : noPhoneHint}
          onPress={() => l.phone && void whatsappClient(l.phone)}
        />
        <ActionTile
          label="חיוג"
          icon={<Feather name="phone" size={17} color={colors.ink} />}
          disabled={!l.phone}
          hint={l.phone ? undefined : noPhoneHint}
          onPress={() => l.phone && callClient(l.phone)}
        />
        <ActionTile label="הערה" icon={<Feather name="edit-3" size={17} color={colors.ink} />} onPress={onNote} />
      </View>
      {!l.phone ? (
        <Text variant="caption" color={colors.inkMuted}>
          {l.weddingId ? 'הטלפון של הזוג יוצג אחרי שיכתבו לך. בינתיים אפשר לכתוב להם כאן באפליקציה.' : 'אין טלפון ללקוח הזה. אפשר להוסיף אותו בפרטי הלקוח.'}
        </Text>
      ) : null}
    </View>
  );
}

const REMINDER_PRESETS: { label: string; days: number }[] = [
  { label: 'היום', days: 0 },
  { label: 'מחר', days: 1 },
  { label: 'בעוד 3 ימים', days: 3 },
  { label: 'בעוד שבוע', days: 7 },
];

/** "In about two hours" (round hour, Israel time); late in the evening: tomorrow morning. */
function laterToday(): { date: string; time: string } {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: APP_TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const at = Math.max(hour + 2, 9);
  return at > 21 ? { date: addDays(todayIso(), 1), time: '09:00' } : { date: todayIso(), time: `${String(at).padStart(2, '0')}:00` };
}

/** One tap fills the text and a sensible time; both stay editable. */
const READY_REMINDERS: { label: string; text: string; when: () => { date: string; time: string } }[] = [
  { label: 'להתקשר מחר', text: 'להתקשר', when: () => ({ date: addDays(todayIso(), 1), time: '10:00' }) },
  { label: 'לשלוח הצעת מחיר', text: 'לשלוח הצעת מחיר', when: laterToday },
  { label: 'לשלוח חוזה', text: 'לשלוח חוזה', when: laterToday },
  { label: 'לבדוק מקדמה', text: 'לבדוק שהמקדמה הועברה', when: () => ({ date: addDays(todayIso(), 2), time: '10:00' }) },
  { label: 'לקבוע פגישה', text: 'לקבוע פגישה', when: () => ({ date: addDays(todayIso(), 1), time: '11:00' }) },
];

/** Why to act now (from real data) and the vendor's own reminder for this client. */
export function LeadNextStep({ lead: l }: { lead: LeadDetailDTO }) {
  const update = useLeadUpdate(l.id);
  const attention = attentionFor(l);
  const [editing, setEditing] = useState(false);
  const [what, setWhat] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('09:00');
  const [error, setError] = useState<string>();

  const startEdit = () => {
    setWhat(l.nextAction ?? '');
    setDate(l.nextActionAt ? isoDateOf(l.nextActionAt) : addDays(todayIso(), 1));
    setTime(l.nextActionAt ? formatTime(l.nextActionAt) : '09:00');
    setError(undefined);
    setEditing(true);
  };
  const save = (json: { nextAction: string | null; nextActionAt: string | null }) =>
    update.mutate(
      { path: `/api/leads/${l.id}`, method: 'PATCH', json },
      { onSuccess: () => setEditing(false), onError: (e) => setError(errorMessage(e)) },
    );

  const reminderDay = l.nextActionAt ? isoDateOf(l.nextActionAt) : null;
  const showAttention = attention && attention.kind !== 'scheduled' && attention.kind !== 'reminder';

  return (
    <LeadSection title="הצעד הבא" action={!editing ? { label: l.nextAction ? 'שינוי' : 'הוספת תזכורת', onPress: startEdit } : undefined}>
      {showAttention ? (
        <View style={styles.attention}>
          <View style={[styles.dot, { backgroundColor: attentionColor(attention) }]} />
          <Text variant="body" color={attentionColor(attention)} style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
            {attention.label}
          </Text>
          {attention.kind === 'reply' && l.conversationId ? (
            <Button label="לתשובה" size="sm" variant="soft" onPress={() => openChat(l.conversationId!)} />
          ) : null}
          {attention.kind === 'receipt' ? (
            <Button label="הוצאת קבלה" size="sm" variant="soft" onPress={() => router.push(newReceiptHref({ leadId: l.id }))} />
          ) : null}
        </View>
      ) : null}

      {editing ? (
        <View style={{ gap: space.md }}>
          <View style={{ gap: space.xs }}>
            <Text variant="caption" color={colors.inkSoft}>
              תזכורות מוכנות
            </Text>
            <View style={styles.presets}>
              {READY_REMINDERS.map((r) => {
                const on = what.trim() === r.text;
                return (
                  <Pressable
                    key={r.label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => {
                      const w = r.when();
                      setWhat(r.text);
                      setDate(w.date);
                      setTime(w.time);
                    }}
                    style={[styles.preset, styles.ready, on && styles.presetOn]}>
                    <Text variant="caption" color={on ? colors.inverse : colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
                      {r.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <TextField label="מה לעשות" value={what} onChangeText={setWhat} placeholder="או לכתוב בעצמכם…" maxLength={200} />
          <View style={styles.presets}>
            {REMINDER_PRESETS.map((p) => {
              const d = addDays(todayIso(), p.days);
              const on = date === d;
              return (
                <Pressable
                  key={p.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setDate(d)}
                  style={[styles.preset, on && styles.presetOn]}>
                  <Text variant="caption" color={on ? colors.inverse : colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.row}>
            <View style={{ flex: 3 }}>
              <DateField label="תאריך" value={date} onChange={setDate} minDate={todayIso()} />
            </View>
            <View style={{ flex: 2 }}>
              <TimeSelect label="שעה" value={time} onChange={setTime} />
            </View>
          </View>
          {error ? (
            <Text variant="caption" color={colors.danger}>
              {error}
            </Text>
          ) : null}
          <View style={styles.row}>
            <Button
              label="שמירה"
              size="sm"
              style={{ flex: 1 }}
              loading={update.isPending}
              disabled={!what.trim()}
              onPress={() => save({ nextAction: what.trim(), nextActionAt: date ? toInstant(date, time) : null })}
            />
            <Button label="ביטול" size="sm" variant="outline" style={{ flex: 1 }} onPress={() => setEditing(false)} />
          </View>
        </View>
      ) : l.nextAction ? (
        <View style={styles.reminder}>
          <Feather name="bell" size={16} color={colors.gold} style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
              {l.nextAction}
            </Text>
            {reminderDay ? (
              <Text variant="caption" color={daysUntil(reminderDay) < 0 ? colors.danger : colors.inkSoft}>
                {`${formatDay(reminderDay)}, ${relativeDays(daysUntil(reminderDay))}, ${formatTime(l.nextActionAt)}`}
              </Text>
            ) : null}
          </View>
          <Button
            label="בוצע"
            icon="check"
            size="sm"
            variant="outline"
            loading={update.isPending}
            onPress={() => save({ nextAction: null, nextActionAt: null })}
          />
        </View>
      ) : !showAttention ? (
        <Text variant="bodySmall" color={colors.inkMuted}>
          אין תזכורת ללקוח הזה. הוסיפו תזכורת כדי שהלקוח יופיע ב״לטיפול היום״ ביום הנכון.
        </Text>
      ) : null}
    </LeadSection>
  );
}

/** The pipeline as steps (it is a real sequence), plus the side exits. */
export function LeadStage({ lead: l, onChange, busy }: { lead: LeadDetailDTO; onChange: (s: LeadStatus) => void; busy?: boolean }) {
  const index = LEAD_PIPELINE.indexOf(l.status);
  return (
    <LeadSection title="שלב">
      <View style={styles.steps} accessibilityRole="radiogroup">
        {LEAD_PIPELINE.map((s, i) => {
          const current = s === l.status;
          const done = index >= 0 && i < index;
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ selected: current, disabled: busy }}
              accessibilityLabel={LEAD_STATUS_LABELS[s]}
              disabled={busy}
              onPress={() => !current && onChange(s)}
              style={styles.step}>
              <View style={styles.track}>
                <View style={[styles.line, { opacity: i === 0 ? 0 : 1 }, (done || current) && styles.lineDone]} />
                <View style={[styles.node, done && styles.nodeDone, current && styles.nodeCurrent]}>
                  {done ? <Feather name="check" size={10} color={colors.inverse} /> : null}
                </View>
                <View style={[styles.line, { opacity: i === LEAD_PIPELINE.length - 1 ? 0 : 1 }, done && styles.lineDone]} />
              </View>
              <Text
                variant="caption"
                align="center"
                numberOfLines={2}
                color={current ? colors.accent : done ? colors.ink : colors.inkSoft}
                style={current ? { fontFamily: fonts.bodyMedium } : undefined}>
                {LEAD_STATUS_LABELS[s]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.exits}>
        {SIDE_EXITS.map((s) => {
          const on = l.status === s;
          return (
            <Pressable
              key={s}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: busy }}
              disabled={busy}
              onPress={() => !on && onChange(s)}
              style={[styles.exit, on && styles.exitOn]}>
              <Text variant="caption" color={on ? colors.inverse : colors.inkSoft} style={{ fontFamily: fonts.bodyMedium }}>
                {LEAD_STATUS_LABELS[s]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </LeadSection>
  );
}

/** Event facts: the vendor's own fields, completed from the couple's profile in SOON. */
export function LeadDetails({ lead: l, onEdit }: { lead: LeadDetailDTO; onEdit: () => void }) {
  const c = l.couple;
  const profileDateDiffers = c?.weddingDate && l.eventDate && c.weddingDate !== l.eventDate;
  const eventDate = l.eventDate ?? c?.weddingDate ?? null;
  return (
    <LeadSection title="פרטי האירוע" action={{ label: 'עריכה', onPress: onEdit }}>
      <Fact
        label="תאריך"
        value={eventDate ? eventDateLine(eventDate) : 'לא נקבע'}
        note={profileDateDiffers ? `בפרופיל של הזוג: ${formatDay(c.weddingDate)}` : undefined}
      />
      {c?.region ? <Fact label="אזור" value={regionLabel(c.region)} /> : null}
      <Fact label="מקום" value={l.location ?? c?.venueName ?? 'לא ידוע'} />
      {l.guestCount ? <Fact label="מוזמנים" value={String(l.guestCount)} /> : null}
      {c?.budgetTotalAgorot ? <Fact label="תקציב החתונה" value={formatAgorot(c.budgetTotalAgorot)} note="התקציב הכולל שהזוג הזין ב־SOON" /> : null}
      {l.packageName ? <Fact label="חבילה" value={l.packageName} /> : null}
      <Fact label="הצעת מחיר" value={l.quotedPriceAgorot ? formatAgorot(l.quotedPriceAgorot) : 'לא נשלחה'} />
      {l.clientPhone ? <Fact label="טלפון" value={l.clientPhone} /> : null}
      {l.clientEmail ? <Fact label="אימייל" value={l.clientEmail} /> : null}
      {l.clientAddress ? <Fact label="כתובת" value={l.clientAddress} /> : null}
      {l.clientIdNumber ? <Fact label='ת"ז / ח"פ' value={l.clientIdNumber} /> : null}
    </LeadSection>
  );
}

/** This client's slots in the vendor's calendar. */
export function LeadCalendar({ lead: l }: { lead: LeadDetailDTO }) {
  const openCalendar = () => router.push('/vendor/calendar' as Href);
  return (
    <LeadSection title="ביומן" action={{ label: 'פתיחת היומן', onPress: openCalendar }}>
      {l.calendar.length ? (
        <View>
          {l.calendar.map((e, i) => {
            const day = isoDateOf(e.startsAt);
            const d = daysUntil(day);
            return (
              <View key={e.id} style={[styles.entry, i === l.calendar.length - 1 && { borderBottomWidth: 0 }]}>
                <View style={styles.entryDate}>
                  <Text style={styles.entryDay}>{day.slice(8, 10)}</Text>
                  <Text variant="caption" color={colors.inkSoft}>
                    {day.slice(5, 7)}.{day.slice(2, 4)}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
                    {e.title ?? CALENDAR_ENTRY_KIND_LABELS[e.kind]}
                  </Text>
                  <Text variant="caption" color={colors.inkMuted}>
                    {[`${formatTime(e.startsAt)}–${formatTime(e.endsAt)}`, AVAILABILITY_STATUS_LABELS[e.status], d >= 0 && d <= 60 ? relativeDays(d) : null]
                      .filter(Boolean)
                      .join('  ·  ')}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <Text variant="bodySmall" color={colors.inkMuted}>
          אין עדיין פגישה או אירוע ביומן ללקוח הזה.
        </Text>
      )}
    </LeadSection>
  );
}

/** Free-text notes, newest dated line first. */
export function LeadNotes({ lead: l, onAdd, onEdit }: { lead: LeadDetailDTO; onAdd: () => void; onEdit: () => void }) {
  return (
    <LeadSection title="הערות" action={l.notes ? { label: 'עריכה', onPress: onEdit } : { label: 'הוספה', onPress: onAdd }}>
      {l.notes ? (
        <Text variant="bodySmall" color={colors.ink} style={{ lineHeight: 22 }}>
          {l.notes}
        </Text>
      ) : (
        <Text variant="bodySmall" color={colors.inkMuted}>
          אין הערות. כאן שומרים מה הזוג ביקש, מה סוכם ומה חשוב לזכור.
        </Text>
      )}
    </LeadSection>
  );
}

/** "Created 3.11, last update 2 days ago": quiet context at the bottom of the screen. */
export function LeadMeta({ lead: l }: { lead: LeadDetailDTO }) {
  return (
    <Text variant="caption" color={colors.inkMuted} align="center">
      {`נוסף ${formatDateTime(l.createdAt)}${l.source === 'app' ? ' דרך SOON' : ''}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: space.sm },
  attention: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  preset: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, borderWidth: hairline, borderColor: colors.line, backgroundColor: colors.surface },
  presetOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  ready: { backgroundColor: colors.offWhite },
  row: { flexDirection: 'row', gap: space.sm },
  reminder: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  steps: { flexDirection: 'row' },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  track: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  line: { flex: 1, height: 2, backgroundColor: colors.line },
  lineDone: { backgroundColor: colors.gold },
  node: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.stoneDeep, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  nodeDone: { backgroundColor: colors.gold, borderColor: colors.gold },
  nodeCurrent: { borderColor: colors.accent, borderWidth: 5 },
  exits: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  exit: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.offWhite },
  exitOn: { backgroundColor: colors.inkSoft },
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderBottomWidth: hairline, borderBottomColor: colors.line },
  entryDate: { width: 44, alignItems: 'center' },
  entryDay: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.ink },
});
