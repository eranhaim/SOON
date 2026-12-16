import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  addDays,
  APP_TIME_ZONE,
  AVAILABILITY_STATUS_LABELS,
  CALENDAR_ENTRY_KIND_LABELS,
  formatAgorot,
  isoDateOf,
  LEAD_STATUS_LABELS,
  shekelsToAgorot,
  todayIso,
  type AvailabilityStatus,
  type CalendarEntryDTO,
  type CalendarEntryKind,
  type CoupleSearchItem,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { CalendarSyncSheet, notifyGoogleResult } from '@/components/CalendarSyncSheet';
import { CoupleSearch } from '@/components/CoupleSearch';
import { DateField } from '@/components/DateField';
import { GuideTarget } from '@/components/GuideTarget';
import { MonthCalendar, type DayMark } from '@/components/MonthCalendar';
import { PressableScale, Reveal } from '@/components/motion';
import { Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { TIME_OPTIONS, TimeSelect } from '@/components/TimeSelect';
import { Card, Chip, ChipGroup, EmptyState, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDateTime, formatDay, formatTime, toInstant } from '@/lib/dates';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

const STATUS_COLOR: Record<AvailabilityStatus, string> = {
  booked: colors.accent,
  pending: colors.gold,
  unavailable: colors.inkMuted,
  available: colors.stoneDeep,
};

/** Every write here changes the calendar, the dashboard counters and possibly a client card. */
const CALENDAR_KEYS = [keys.calendar, keys.dashboard, keys.leads];

/** Vendor calendar (spec §11): bookings, holds and personal time; drives "available on your date". */
export default function VendorCalendar() {
  const { google } = useLocalSearchParams<{ google?: string }>();
  // Back from Google on the web (the app gets the answer inside the sync sheet).
  useEffect(() => notifyGoogleResult(google), [google]);
  const q = useApiQuery<CalendarEntryDTO[]>(keys.calendar, '/api/calendar');
  const [month, setMonth] = useState(todayIso());
  const [selected, setSelected] = useState(todayIso());
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const entries = useMemo(() => q.data ?? [], [q.data]);

  const marks = useMemo(() => {
    const m: Record<string, DayMark[]> = {};
    for (const e of entries) {
      const day = isoDateOf(e.startsAt);
      (m[day] ??= []).push({ color: STATUS_COLOR[e.status], filled: e.status === 'booked' });
    }
    return m;
  }, [entries]);

  const dayEntries = entries.filter((e) => isoDateOf(e.startsAt) === selected);
  const monthKey = month.slice(0, 7);
  const monthEntries = entries.filter((e) => isoDateOf(e.startsAt).startsWith(monthKey));
  const bookedThisMonth = monthEntries.filter((e) => e.status === 'booked').length;

  return (
    <Screen
      eyebrow="יומן"
      title="היומן שלי"
      subtitle="מה שתסמנו כאן קובע אם תופיעו כ״פנויים״ לזוגות"
      refreshing={q.isRefetching}
      onRefresh={() => q.refetch()}
      right={
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <GuideTarget id="vendor.calendar.sync">
            <Button label="סנכרון" icon="refresh-cw" size="sm" variant="outline" onPress={() => setSyncing(true)} />
          </GuideTarget>
          <GuideTarget id="vendor.calendar.add">
            <Button label="צור אירוע" icon="plus" size="sm" onPress={() => setAdding(true)} />
          </GuideTarget>
        </View>
      }>
      <Reveal style={styles.calendarCard}>
        <MonthCalendar month={month} onMonthChange={setMonth} selected={selected} onSelect={setSelected} marks={marks} />
        <View style={styles.legend}>
          {(['booked', 'pending', 'unavailable'] as const).map((s) => (
            <View key={s} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: STATUS_COLOR[s] }]} />
              <Text variant="caption" color={colors.inkSoft}>
                {AVAILABILITY_STATUS_LABELS[s]}
              </Text>
            </View>
          ))}
        </View>
      </Reveal>

      <View style={styles.monthStats}>
        <Text variant="bodySmall" color={colors.inkSoft}>
          החודש
        </Text>
        <Text variant="label" color={colors.accent}>{`${bookedThisMonth} אירועים סגורים · ${monthEntries.length} רשומות`}</Text>
      </View>

      <Text variant="h2">{formatDay(selected)}</Text>
      {q.isError && !q.data ? (
        <Card tone="muted">
          <EmptyState
            icon="wifi-off"
            title="לא הצלחנו לטעון את היומן"
            body={errorMessage(q.error)}
            action={<Button label="נסו שוב" variant="outline" size="sm" icon="refresh-cw" onPress={() => q.refetch()} />}
          />
        </Card>
      ) : dayEntries.length ? (
        <View style={{ gap: space.sm }}>
          {dayEntries.map((e, i) => (
            <Reveal key={e.id} index={i}>
              <PressableScale
                scaleTo={0.98}
                accessibilityRole="button"
                accessibilityHint="פתיחת פרטי הרשומה"
                onPress={() => setOpenId(e.id)}
                style={[styles.entry, { borderRightColor: STATUS_COLOR[e.status] }]}>
                <View style={styles.time}>
                  <Text style={{ fontFamily: fonts.displayMedium, fontSize: 16, color: colors.ink }}>{formatTime(e.startsAt)}</Text>
                  <Text variant="caption" color={colors.inkMuted}>
                    {formatTime(e.endsAt)}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="h3" numberOfLines={1}>
                    {entryTitle(e)}
                  </Text>
                  <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
                    {[
                      AVAILABILITY_STATUS_LABELS[e.status],
                      CALENDAR_ENTRY_KIND_LABELS[e.kind],
                      e.title && e.coupleNames ? e.coupleNames : null,
                      e.location,
                      e.depositAgorot ? `מקדמה ${formatAgorot(e.depositAgorot)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  {e.quotedPriceAgorot ? (
                    <Text variant="caption" color={colors.success}>{`שולם ${formatAgorot(e.paidAgorot)} מתוך ${formatAgorot(e.quotedPriceAgorot)}`}</Text>
                  ) : null}
                </View>
                <Feather name="chevron-left" size={18} color={colors.stoneDeep} />
              </PressableScale>
            </Reveal>
          ))}
        </View>
      ) : (
        <Card tone="muted">
          <EmptyState icon="sun" title="יום פנוי" body="אין אירועים ביום הזה. זוגות יראו אתכם כפנויים בתאריך." />
        </Card>
      )}

      <AddEntrySheet visible={adding} date={selected} entries={entries} onClose={() => setAdding(false)} />
      <EntrySheet entry={entries.find((e) => e.id === openId) ?? null} entries={entries} onClose={() => setOpenId(null)} />
      <CalendarSyncSheet visible={syncing} onClose={() => setSyncing(false)} />
    </Screen>
  );
}

const entryTitle = (e: CalendarEntryDTO) => e.title ?? e.coupleNames ?? e.clientName ?? CALENDAR_ENTRY_KIND_LABELS[e.kind];

const KIND_CHIPS: { key: CalendarEntryKind; label: string }[] = [
  { key: 'event', label: 'אירוע' },
  { key: 'meeting', label: 'פגישה' },
  { key: 'call', label: 'שיחת התאמה' },
  { key: 'personal', label: 'אישי / חופש' },
  { key: 'other', label: 'אחר' },
];

/** Who the entry is for: nobody, the client it already has, or a couple just picked from SOON. */
type Link = { type: 'none' } | { type: 'current'; label: string; couple: boolean } | { type: 'picked'; couple: CoupleSearchItem };

type Draft = {
  kind: CalendarEntryKind;
  status: AvailabilityStatus;
  title: string;
  day: string | null;
  start: string;
  end: string;
  location: string;
  deposit: string;
  note: string;
  link: Link;
};

const blankDraft = (day: string): Draft => ({
  kind: 'event',
  status: 'booked',
  title: '',
  day,
  start: '18:00',
  end: '23:30',
  location: '',
  deposit: '',
  note: '',
  link: { type: 'none' },
});

// "HH:MM" on the Israeli wall clock (the form works in local time, like toInstant).
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clockOf = (iso: string) => clockFmt.format(new Date(iso));
/** Agorot → the deposit field text, without rounding away agorot. */
const shekelsText = (agorot: number) => (agorot % 100 ? (agorot / 100).toFixed(2) : String(agorot / 100));

function draftOf(e: CalendarEntryDTO): Draft {
  return {
    kind: e.kind,
    status: e.status,
    title: e.title ?? '',
    day: isoDateOf(e.startsAt),
    start: clockOf(e.startsAt),
    end: clockOf(e.endsAt),
    location: e.location ?? '',
    deposit: e.depositAgorot != null ? shekelsText(e.depositAgorot) : '',
    note: e.note ?? '',
    link: e.leadId ? { type: 'current', label: e.coupleNames ?? e.clientName ?? 'לקוח', couple: !!e.weddingId } : { type: 'none' },
  };
}

/** The time list, plus an off-grid time an existing entry already has (e.g. 10:15). */
function timeOptions(value: string) {
  if (TIME_OPTIONS.includes(value)) return TIME_OPTIONS;
  return [...TIME_OPTIONS.slice(0, -1), value].sort().concat('00:00');
}

/** Start and end instants of a draft. An end at or before the start ends the next day. */
function draftTimes(d: Draft & { day: string }) {
  const endDay = d.end <= d.start ? addDays(d.day, 1) : d.day;
  return { startsAt: toInstant(d.day, d.start), endsAt: toInstant(endDay, d.end) };
}

/** Checks a draft before saving. Returns an error message, or null. */
function draftError(d: Draft): string | null {
  if (!d.day) return 'בחרו תאריך';
  if (d.kind === 'event' && d.deposit.trim() && shekelsToAgorot(d.deposit) == null) return 'סכום המקדמה לא תקין';
  return null;
}

/** New calendar entry: what, which couple (from SOON), when (times from a list), where, deposit. */
function AddEntrySheet({ visible, date, entries, onClose }: { visible: boolean; date: string; entries: CalendarEntryDTO[]; onClose: () => void }) {
  const [draft, setDraft] = useState(() => blankDraft(date));
  const [error, setError] = useState<string>();
  const create = useApiMutation({ invalidate: CALENDAR_KEYS });

  // The sheet opens on the day the vendor tapped.
  const [seenDate, setSeenDate] = useState(date);
  if (date !== seenDate) {
    setSeenDate(date);
    setDraft((d) => ({ ...d, day: date }));
  }

  function save() {
    setError(undefined);
    const problem = draftError(draft);
    if (problem || !draft.day) return setError(problem ?? 'בחרו תאריך');
    const d = { ...draft, day: draft.day };
    create.mutate(
      {
        path: '/api/calendar',
        json: {
          status: d.status,
          kind: d.kind,
          ...draftTimes(d),
          title: d.title.trim() || null,
          location: d.kind === 'personal' ? null : d.location.trim() || null,
          note: d.note.trim() || null,
          weddingId: d.kind !== 'personal' && d.link.type === 'picked' ? d.link.couple.weddingId : null,
          deposit: d.kind === 'event' ? shekelsToAgorot(d.deposit) : null,
        },
      },
      {
        onSuccess: () => {
          setDraft(blankDraft(date));
          onClose();
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      eyebrow={draft.day ? formatDay(draft.day) : 'יומן'}
      title="רשומה חדשה ביומן"
      footer={<Button label="שמירה" style={{ flex: 1 }} loading={create.isPending} onPress={save} />}>
      <EntryFields draft={draft} onChange={setDraft} entries={entries} />
      {error ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}

/** Any calendar entry: all its details, then edit or delete. Lead-linked entries open the client card. */
function EntrySheet({ entry, entries, onClose }: { entry: CalendarEntryDTO | null; entries: CalendarEntryDTO[]; onClose: () => void }) {
  // Keep the last entry on screen while the sheet slides away (and after a delete).
  const [last, setLast] = useState(entry);
  if (entry && entry !== last) setLast(entry);
  const e = entry ?? last;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string>();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const id = entry?.id ?? null;
  if (id !== openFor) {
    // Every open starts in the details view.
    setOpenFor(id);
    setEditing(false);
    setDraft(null);
    setError(undefined);
  }

  const update = useApiMutation<CalendarEntryDTO>({ invalidate: CALENDAR_KEYS });
  const remove = useApiMutation({ invalidate: CALENDAR_KEYS });
  if (!e) return null;
  const entryId = e.id;

  function startEdit() {
    if (!e) return;
    setDraft(draftOf(e));
    setError(undefined);
    setEditing(true);
  }

  function save() {
    if (!e || !draft) return;
    setError(undefined);
    const problem = draftError(draft);
    if (problem || !draft.day) return setError(problem ?? 'בחרו תאריך');
    const d = { ...draft, day: draft.day };
    const before = draftOf(e);
    const json: Record<string, unknown> = {
      status: d.status,
      kind: d.kind,
      title: d.title.trim() || null,
      location: d.kind === 'personal' ? null : d.location.trim() || null,
      note: d.note.trim() || null,
      deposit: d.kind === 'event' ? shekelsToAgorot(d.deposit) : null,
    };
    // Send the times only when they changed, so entries made elsewhere (several days long) stay intact.
    if (d.day !== before.day || d.start !== before.start || d.end !== before.end) Object.assign(json, draftTimes(d));
    if (d.kind !== 'personal') {
      if (d.link.type === 'picked') json.weddingId = d.link.couple.weddingId;
      else if (d.link.type === 'none' && e.leadId) Object.assign(json, { leadId: null, weddingId: null });
    }
    update.mutate(
      { path: `/api/calendar/${e.id}`, method: 'PATCH', json },
      {
        onSuccess: () => {
          setEditing(false);
          notify('הרשומה עודכנה', undefined, 'success');
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  }

  async function del() {
    const ok = await confirm('למחוק את הרשומה?', 'הרשומה תימחק מהיומן, וגם מיומן Google אם הוא מחובר. אי אפשר לבטל את המחיקה.', 'מחיקה', {
      destructive: true,
    });
    if (!ok) return;
    remove.mutate(
      { path: `/api/calendar/${entryId}`, method: 'DELETE' },
      {
        onSuccess: () => {
          onClose();
          notify('הרשומה נמחקה', undefined, 'success');
        },
        onError: (err) => notify('המחיקה נכשלה', errorMessage(err), 'error'),
      },
    );
  }

  function openLead() {
    if (!e?.leadId) return;
    const leadId = e.leadId;
    onClose();
    router.push({ pathname: '/vendor/lead/[id]', params: { id: leadId } });
  }

  const day = isoDateOf(e.startsAt);
  const endDay = isoDateOf(e.endsAt);
  const nextDay = addDays(day, 1);
  const timeText =
    endDay === day || (endDay === nextDay && clockOf(e.endsAt) === '00:00')
      ? `${formatTime(e.startsAt)}–${formatTime(e.endsAt)}`
      : endDay === nextDay
        ? `${formatTime(e.startsAt)}–${formatTime(e.endsAt)} (מסתיים למחרת)`
        : `${formatTime(e.startsAt)} עד ${formatDateTime(e.endsAt)}`;
  const who = e.coupleNames ?? e.clientName;

  return (
    <Sheet
      visible={!!entry}
      onClose={onClose}
      eyebrow={formatDay(editing && draft?.day ? draft.day : day)}
      title={editing ? 'עריכת הרשומה' : entryTitle(e)}
      footer={
        editing ? (
          <>
            <Button
              label="ביטול"
              variant="outline"
              disabled={update.isPending}
              onPress={() => {
                setEditing(false);
                setError(undefined);
              }}
            />
            <Button label="שמירת השינויים" style={{ flex: 1 }} loading={update.isPending} onPress={save} />
          </>
        ) : (
          <>
            <Button label="מחיקה" variant="ghost" icon="trash-2" loading={remove.isPending} onPress={del} />
            <Button label="עריכה" icon="edit-2" style={{ flex: 1 }} disabled={remove.isPending} onPress={startEdit} />
          </>
        )
      }>
      {editing && draft ? (
        <>
          <EntryFields draft={draft} onChange={(next) => setDraft((cur) => (cur ? (typeof next === 'function' ? next(cur) : next) : cur))} entries={entries} editingId={e.id} />
          {error ? (
            <Text variant="bodySmall" color={colors.danger}>
              {error}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <View style={styles.badges}>
            <View style={[styles.statusBadge, { backgroundColor: e.status === 'booked' ? colors.accentSoft : colors.offWhite }]}>
              <View style={[styles.legendDot, { backgroundColor: STATUS_COLOR[e.status] }]} />
              <Text variant="caption" color={e.status === 'booked' ? colors.accent : colors.inkSoft} style={{ fontFamily: fonts.bodyMedium }}>
                {AVAILABILITY_STATUS_LABELS[e.status]}
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: colors.offWhite }]}>
              <Text variant="caption" color={colors.inkSoft} style={{ fontFamily: fonts.bodyMedium }}>
                {CALENDAR_ENTRY_KIND_LABELS[e.kind]}
              </Text>
            </View>
          </View>

          <Card style={{ gap: space.md }}>
            <Detail icon="clock" label="מתי" value={timeText} />
            {who ? <Detail icon={e.weddingId ? 'heart' : 'user'} label={e.weddingId ? 'הזוג' : 'הלקוח'} value={who} /> : null}
            {e.clientPhone ? <Detail icon="phone" label="טלפון" value={e.clientPhone} /> : null}
            {e.leadStatus ? <Detail icon="flag" label="סטטוס הלקוח" value={LEAD_STATUS_LABELS[e.leadStatus]} /> : null}
            {e.location ? <Detail icon="map-pin" label="מיקום" value={e.location} /> : null}
            {e.depositAgorot ? <Detail icon="credit-card" label="מקדמה" value={formatAgorot(e.depositAgorot)} /> : null}
            {e.quotedPriceAgorot ? (
              <Detail icon="trending-up" label="תשלומים" value={`שולם ${formatAgorot(e.paidAgorot)} מתוך ${formatAgorot(e.quotedPriceAgorot)}`} />
            ) : null}
            {e.note ? <Detail icon="file-text" label="הערות" value={e.note} /> : null}
          </Card>

          {e.leadId ? <Button label="פתיחת כרטיס הלקוח" variant="soft" icon="user" onPress={openLead} /> : null}
          {e.status === 'booked' ? (
            <Text variant="caption" color={colors.inkMuted}>
              ביום של אירוע סגור זוגות רואים אתכם כתפוסים.
            </Text>
          ) : null}
        </>
      )}
    </Sheet>
  );
}

function Detail({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Feather name={icon} size={16} color={colors.gold} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="caption" color={colors.inkMuted}>
          {label}
        </Text>
        <Text>{value}</Text>
      </View>
    </View>
  );
}

/** The form shared by "new entry" and "edit entry". */
function EntryFields({
  draft,
  onChange,
  entries,
  editingId,
}: {
  draft: Draft;
  onChange: (next: Draft | ((d: Draft) => Draft)) => void;
  entries: CalendarEntryDTO[];
  editingId?: string;
}) {
  const [picking, setPicking] = useState(false);
  const set = (patch: Partial<Draft>) => onChange((d) => ({ ...d, ...patch }));

  function pickKind(k: CalendarEntryKind) {
    const patch: Partial<Draft> = { kind: k };
    if (k === 'personal') patch.status = 'unavailable';
    else if (draft.status === 'unavailable' || draft.status === 'available') patch.status = 'booked';
    if (k === 'meeting' || k === 'call') Object.assign(patch, { start: '10:00', end: k === 'call' ? '10:30' : '11:00' });
    else if (k === 'event') Object.assign(patch, { start: '18:00', end: '23:30' });
    set(patch);
  }

  // A soft notice only: the vendor may add anything on a booked day (couples still see the day as taken).
  const booked = draft.day ? entries.find((x) => x.id !== editingId && x.status === 'booked' && isoDateOf(x.startsAt) === draft.day) : undefined;
  const statuses: AvailabilityStatus[] = draft.status === 'booked' || draft.status === 'pending' ? ['booked', 'pending'] : ['booked', 'pending', draft.status];

  return (
    <>
      <ChipGroup>
        {KIND_CHIPS.map((k) => (
          <Chip key={k.key} label={k.label} selected={draft.kind === k.key} onPress={() => pickKind(k.key)} />
        ))}
      </ChipGroup>
      {draft.kind !== 'personal' ? (
        <ChipGroup>
          {statuses.map((s) => (
            <Chip key={s} label={AVAILABILITY_STATUS_LABELS[s]} selected={draft.status === s} onPress={() => set({ status: s })} />
          ))}
        </ChipGroup>
      ) : null}

      {draft.kind !== 'personal' ? (
        <View style={{ gap: space.sm }}>
          <Text variant="caption" color={colors.inkSoft}>
            הזוג או הלקוח (לא חובה)
          </Text>
          {draft.link.type !== 'none' ? (
            <View style={styles.couplePill}>
              <Feather name={draft.link.type === 'current' && !draft.link.couple ? 'user' : 'heart'} size={14} color={colors.accent} />
              <Text variant="bodySmall" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
                {draft.link.type === 'picked' ? draft.link.couple.names : draft.link.label}
              </Text>
              <PressableScale accessibilityRole="button" accessibilityLabel="הסרת הקישור ללקוח" onPress={() => set({ link: { type: 'none' } })} hitSlop={8}>
                <Feather name="x" size={16} color={colors.inkMuted} />
              </PressableScale>
            </View>
          ) : picking ? (
            <CoupleSearch
              onPick={(c) => {
                set({ link: { type: 'picked', couple: c } });
                setPicking(false);
              }}
            />
          ) : (
            <Button variant="outline" size="sm" icon="search" label="חיפוש זוג מ־SOON" onPress={() => setPicking(true)} />
          )}
          {draft.link.type === 'picked' ? (
            <Text variant="caption" color={colors.inkMuted}>
              הרשומה תופיע בכרטיס הלקוח וגם ביומן של הזוג.
            </Text>
          ) : null}
        </View>
      ) : null}

      <TextField
        label="כותרת"
        placeholder={draft.kind === 'personal' ? 'חופשה, יום אישי…' : 'אירוע, שיחת התאמה, אחר…'}
        value={draft.title}
        onChangeText={(title) => set({ title })}
      />
      <DateField label="תאריך" value={draft.day} onChange={(day) => set({ day })} />
      {booked ? (
        <View style={styles.notice} accessibilityRole="alert">
          <Feather name="info" size={16} color={colors.gold} style={{ marginTop: 2 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
              שימו לב: יש אירוע סגור ביום הזה
            </Text>
            <Text variant="caption" color={colors.inkSoft} numberOfLines={1}>
              {`${entryTitle(booked)} · ${formatTime(booked.startsAt)}. אפשר לשמור בכל זאת.`}
            </Text>
          </View>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ flex: 1 }}>
          <TimeSelect label="משעה" value={draft.start} onChange={(start) => set({ start })} options={timeOptions(draft.start)} />
        </View>
        <View style={{ flex: 1 }}>
          <TimeSelect label="עד שעה" value={draft.end} onChange={(end) => set({ end })} options={timeOptions(draft.end)} />
        </View>
      </View>
      {draft.end <= draft.start ? (
        <Text variant="caption" color={colors.inkMuted}>
          {draft.end === '00:00' ? 'מסתיים בחצות.' : 'מסתיים למחרת.'}
        </Text>
      ) : null}
      {draft.kind !== 'personal' ? (
        <>
          <TextField label="מיקום" placeholder="שם האולם או הכתובת" value={draft.location} onChangeText={(location) => set({ location })} />
          {draft.kind === 'event' ? (
            <TextField label="מקדמה (₪)" ltr keyboardType="decimal-pad" value={draft.deposit} onChangeText={(deposit) => set({ deposit })} placeholder="0" />
          ) : null}
        </>
      ) : null}
      <TextField label="הערות" value={draft.note} onChangeText={(note) => set({ note })} multiline style={{ minHeight: 70, textAlignVertical: 'top' }} />
    </>
  );
}

const styles = StyleSheet.create({
  calendarCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.md, gap: space.md, ...shadow.sm },
  legend: { flexDirection: 'row', justifyContent: 'center', gap: space.lg },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  monthStats: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderRightWidth: 4,
    ...shadow.sm,
  },
  time: { alignItems: 'center', width: 52 },
  couplePill: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.accentSoft },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill },
  detail: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.goldSoft },
});
