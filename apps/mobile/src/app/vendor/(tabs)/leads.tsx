import Feather from '@expo/vector-icons/Feather';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  ACTIVE_LEAD_STATUSES,
  LEAD_PIPELINE,
  LEAD_STATUS_LABELS,
  shekelsToAgorot,
  type LeadListItem,
  type LeadsDTO,
  type LeadStatus,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { FindCoupleSheet } from '@/components/crm/FindCoupleSheet';
import { LeadRow } from '@/components/crm/LeadRow';
import { StageTabs, type StageTab } from '@/components/crm/StageTabs';
import { DateField } from '@/components/DateField';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { EmptyState } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { attentionFor } from '@/lib/crm';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, hairline, radius, space, textStart } from '@/theme/tokens';

/** Lists beside the pipeline. "Active" is the default view. */
const SIDE_LISTS: { key: string; label: string; statuses: LeadStatus[] }[] = [
  { key: 'pending', label: LEAD_STATUS_LABELS.pending, statuses: ['pending'] },
  { key: 'closed', label: 'לא רלוונטי / בוטל', statuses: ['lost', 'cancelled'] },
];

/** Earliest event first, undated last. */
function byEventDate(a: LeadListItem, b: LeadListItem) {
  const ka = a.eventDate ?? '9999';
  const kb = b.eventDate ?? '9999';
  return ka.localeCompare(kb) || b.updatedAt.localeCompare(a.updatedAt);
}

function matches(l: LeadListItem, term: string) {
  if (!term) return true;
  const t = term.toLowerCase();
  return [l.clientName, l.phone, l.location].some((v) => v?.toLowerCase().includes(t));
}

/**
 * Clients (spec §10): who needs the vendor today, then every client by stage. Every line comes
 * from real data: messages, the vendor's reminders, payments, event dates.
 */
export default function VendorLeads() {
  const q = useApiQuery<LeadsDTO>(keys.leads, '/api/leads');
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [stage, setStage] = useState('active');
  const [search, setSearch] = useState('');
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const term = search.trim();

  const tabs: StageTab[] = [
    { key: 'active', label: 'פעילים', count: items.filter((l) => ACTIVE_LEAD_STATUSES.includes(l.status)).length },
    ...LEAD_PIPELINE.map((s) => ({ key: s, label: LEAD_STATUS_LABELS[s], count: items.filter((l) => l.status === s).length, step: true })),
    ...SIDE_LISTS.map((s) => ({ key: s.key, label: s.label, count: items.filter((l) => s.statuses.includes(l.status)).length })),
  ];

  const { today, rest } = useMemo(() => {
    const statuses: LeadStatus[] =
      stage === 'active' ? ACTIVE_LEAD_STATUSES : (SIDE_LISTS.find((s) => s.key === stage)?.statuses ?? [stage as LeadStatus]);
    // A search looks through every client, whatever stage is selected.
    const pool = items.filter((l) => (term ? true : statuses.includes(l.status)) && matches(l, term));
    const withAttention = pool.map((l) => ({ l, a: attentionFor(l) }));
    const urgent = withAttention
      .filter((x) => x.a?.urgent)
      .sort((x, y) => x.a!.rank - y.a!.rank || byEventDate(x.l, y.l))
      .map((x) => x.l);
    const others = withAttention
      .filter((x) => !x.a?.urgent)
      .map((x) => x.l)
      .sort(byEventDate);
    return { today: urgent, rest: others };
  }, [items, stage, term]);

  const showStage = stage === 'active' || !!term;
  const empty = !q.isPending && items.length === 0;

  // The app bar above holds the top safe area.
  return (
    <SafeAreaView style={styles.root} edges={[]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.accent} />}>
        <View style={styles.column}>
          <View style={styles.head}>
            <Text variant="h1" style={{ flex: 1, minWidth: 120 }}>
              לקוחות
            </Text>
            <Button label="מציאת זוג" icon="search" size="sm" variant="outline" onPress={() => setFinding(true)} />
            <Button label="לקוח חדש" icon="plus" size="sm" onPress={() => setAdding(true)} />
          </View>

          {q.isPending ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: space.xl }} />
          ) : empty ? (
            <EmptyState
              icon="users"
              title="עוד אין לקוחות"
              body="פניות של זוגות מ־SOON יופיעו כאן לבד. אפשר גם למצוא זוג לפי שם המשתמש שלו, או להוסיף לקוח שהגיע מבחוץ."
            />
          ) : (
            <>
              <View style={styles.search}>
                <Feather name="search" size={16} color={colors.inkMuted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="חיפוש לפי שם, טלפון או מקום"
                  placeholderTextColor={colors.inkMuted}
                  style={[styles.searchInput, { textAlign: textStart }, { outlineStyle: 'none' } as object]}
                  accessibilityLabel="חיפוש לקוח"
                />
                {search ? (
                  <Feather name="x" size={16} color={colors.inkMuted} onPress={() => setSearch('')} accessibilityLabel="ניקוי החיפוש" />
                ) : null}
              </View>

              {!term ? (
                <View style={styles.tabsBleed}>
                  <StageTabs tabs={tabs} value={stage} onChange={setStage} />
                </View>
              ) : null}

              {today.length ? (
                <Section title="לטיפול היום" count={today.length}>
                  {today.map((l, i) => (
                    <LeadRow key={l.id} lead={l} showStage={showStage} last={i === today.length - 1} />
                  ))}
                </Section>
              ) : null}

              {rest.length ? (
                <Section title={today.length ? 'שאר הלקוחות' : undefined} count={today.length ? rest.length : undefined}>
                  {rest.map((l, i) => (
                    <LeadRow key={l.id} lead={l} showStage={showStage} last={i === rest.length - 1} />
                  ))}
                </Section>
              ) : null}

              {!today.length && !rest.length ? (
                <Text variant="bodySmall" color={colors.inkMuted} align="center" style={{ paddingVertical: space.xl }}>
                  {term ? `אין לקוח שמתאים ל״${term}״.` : 'אין לקוחות בשלב הזה.'}
                </Text>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>

      <AddLeadSheet visible={adding} onClose={() => setAdding(false)} />
      <FindCoupleSheet visible={finding} onClose={() => setFinding(false)} />
    </SafeAreaView>
  );
}

function Section({ title, count, children }: { title?: string; count?: number; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      {title ? (
        <View style={styles.sectionHead}>
          <Text variant="h3">{title}</Text>
          {count != null ? (
            <Text variant="bodySmall" color={colors.inkMuted}>
              {count}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.list}>{children}</View>
    </View>
  );
}

/** A client who isn't in SOON (phone call, Instagram, a referral). */
function AddLeadSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string>();
  const create = useApiMutation({ invalidate: [keys.leads, keys.dashboard] });

  function save() {
    setError(undefined);
    create.mutate(
      {
        path: '/api/leads',
        json: { clientName: name.trim(), clientPhone: phone.trim() || null, eventDate: date, quotedPrice: shekelsToAgorot(price) },
      },
      {
        onSuccess: () => {
          setName('');
          setPhone('');
          setDate(null);
          setPrice('');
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
      title="לקוח חדש"
      footer={<Button label="שמירה" style={{ flex: 1 }} loading={create.isPending} disabled={!name.trim()} onPress={save} />}>
      <Text variant="bodySmall" color={colors.inkSoft}>
        לקוח שהגיע מחוץ ל־SOON. זוג שרשום ב־SOON מוצאים לפי שם המשתמש שלו, בכפתור ״מציאת זוג״.
      </Text>
      <TextField label="שם הלקוח / הזוג" value={name} onChangeText={setName} />
      <TextField label="טלפון" ltr keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
      <DateField label="תאריך האירוע" value={date} onChange={setDate} clearable />
      <TextField label="הצעת מחיר (₪)" ltr keyboardType="number-pad" value={price} onChangeText={setPrice} error={error} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { alignItems: 'center', paddingBottom: space.xxxl },
  column: { width: '100%', maxWidth: 880, padding: space.lg, gap: space.lg },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  tabsBleed: { marginHorizontal: -space.lg },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, paddingHorizontal: space.xs },
  list: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 46,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  searchInput: { flex: 1, height: '100%', fontFamily: fonts.body, fontSize: 15, color: colors.ink },
});
