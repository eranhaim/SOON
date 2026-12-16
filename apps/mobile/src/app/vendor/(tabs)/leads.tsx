import Feather from '@expo/vector-icons/Feather';
import { router, type Href } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ACTIVE_LEAD_STATUSES, type LeadListItem, type LeadsDTO, type LeadStatus } from '@soon/shared';

import { Button } from '@/components/Button';
import { NewContractSheet } from '@/components/contracts/NewContractSheet';
import { AddLeadSheet, type CreatedLead } from '@/components/crm/AddLeadSheet';
import { FindCoupleSheet } from '@/components/crm/FindCoupleSheet';
import { LeadRow } from '@/components/crm/LeadRow';
import { newReceiptHref, offerReceipt } from '@/components/crm/receipts';
import { StagePicker } from '@/components/crm/StagePicker';
import { useBookedFollowUp } from '@/components/crm/useBookedFollowUp';
import { PressableScale } from '@/components/motion';
import { Segmented } from '@/components/Segmented';
import { Text } from '@/components/Text';
import { EmptyState, type IconName } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { attentionFor } from '@/lib/crm';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, hairline, radius, shadow, space, textStart } from '@/theme/tokens';

type Filter = 'active' | 'closed' | 'all';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'active', label: 'פעילים' },
  { key: 'closed', label: 'סגורים' },
  { key: 'all', label: 'הכל' },
];

const isActive = (l: LeadListItem) => ACTIVE_LEAD_STATUSES.includes(l.status);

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
 * Clients (spec §10). Top: the four things a vendor starts from (receipt, contract, new client,
 * a couple from SOON) and their documents. Then the clients: who needs the vendor today, then
 * everyone else, each with its stage chip (tap to move it) and the balance still due.
 */
export default function VendorLeads() {
  const q = useApiQuery<LeadsDTO>(keys.leads, '/api/leads');
  const [adding, setAdding] = useState(false);
  const [finding, setFinding] = useState(false);
  const [contracting, setContracting] = useState(false);
  const [filter, setFilter] = useState<Filter>('active');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState<LeadListItem | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const booked = useBookedFollowUp();
  const stage = useApiMutation<LeadListItem & { suggestCalendar?: boolean; suggestContract?: boolean }>({
    invalidate: [keys.leads, keys.dashboard, keys.calendar],
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const term = search.trim();

  const { today, rest } = useMemo(() => {
    // A search looks through every client, whatever the filter.
    const pool = items.filter((l) => (term || filter === 'all' ? true : filter === 'active' ? isActive(l) : !isActive(l)) && matches(l, term));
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
  }, [items, filter, term]);

  function setStatus(l: LeadListItem, status: LeadStatus) {
    setPicking(null);
    setSavingId(l.id);
    stage.mutate(
      { path: `/api/leads/${l.id}`, method: 'PATCH', json: { status } },
      {
        onSuccess: (res) => booked.offer(res),
        onError: (e) => notify('השלב לא עודכן', errorMessage(e), 'error'),
        onSettled: () => setSavingId(null),
      },
    );
  }

  /** After "new client": the receipt for a deposit first, then the booked follow-ups. */
  async function created(lead: CreatedLead) {
    notify('הלקוח נוסף', lead.clientName);
    if (lead.depositPaymentId && (await offerReceipt(lead.id, lead.depositPaymentId))) return;
    booked.offer(lead);
  }

  const empty = !q.isPending && !q.isError && items.length === 0;
  const counts = q.data?.docCounts;
  const shown = today.length + rest.length;

  // The app bar above holds the top safe area.
  return (
    <SafeAreaView style={styles.root} edges={[]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.accent} />}>
        <View style={styles.column}>
          <Text variant="h1" style={{ marginTop: space.sm }}>
            לקוחות
          </Text>

          <View style={styles.actions}>
            <QuickAction icon="file-text" label="הוצאת קבלה" onPress={() => router.push(newReceiptHref())} />
            <QuickAction icon="edit-3" label="חוזה חדש" onPress={() => setContracting(true)} />
            <QuickAction icon="user-plus" label="לקוח חדש" onPress={() => setAdding(true)} primary />
            <QuickAction icon="search" label="מציאת זוג מ־SOON" onPress={() => setFinding(true)} />
          </View>

          <PressableScale
            scaleTo={0.98}
            accessibilityRole="button"
            accessibilityLabel="המסמכים שלי"
            onPress={() => router.push('/vendor/documents' as Href)}
            style={styles.docs}>
            <View style={styles.docsIcon}>
              <Feather name="folder" size={18} color={colors.gold} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="h3">המסמכים שלי</Text>
              <Text variant="caption" color={colors.inkSoft}>
                {counts ? `${countText(counts.receipts, 'קבלה אחת', 'קבלות')}  ·  ${countText(counts.contracts, 'חוזה אחד', 'חוזים')}` : 'קבלות, חוזים ומסמכים'}
              </Text>
            </View>
            <Feather name="chevron-left" size={18} color={colors.inkMuted} />
          </PressableScale>

          {q.isPending ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: space.xl }} />
          ) : q.isError ? (
            <EmptyState
              icon="wifi-off"
              title="הרשימה לא נטענה"
              body={errorMessage(q.error)}
              action={<Button label="לנסות שוב" variant="outline" size="sm" onPress={() => void q.refetch()} />}
            />
          ) : empty ? (
            <EmptyState
              icon="users"
              title="עוד אין לקוחות"
              body="פניות של זוגות מ־SOON יופיעו כאן לבד. אפשר גם להוסיף לקוח שהגיע מבחוץ, עם המקדמה שכבר שילם."
              action={
                <View style={{ gap: space.sm, alignItems: 'center' }}>
                  <Button label="הוספת לקוח ראשון" icon="user-plus" onPress={() => setAdding(true)} />
                  <Button label="מציאת זוג מ־SOON" icon="search" variant="ghost" size="sm" onPress={() => setFinding(true)} />
                </View>
              }
            />
          ) : (
            <View style={{ gap: space.md }}>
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

              {!term ? <Segmented options={FILTERS} value={filter} onChange={setFilter} /> : null}

              {today.length ? (
                <Section title="לטיפול היום" count={today.length}>
                  {today.map((l, i) => (
                    <LeadRow key={l.id} lead={l} onStage={setPicking} busy={savingId === l.id} last={i === today.length - 1} />
                  ))}
                </Section>
              ) : null}

              {rest.length ? (
                <Section title={today.length ? 'שאר הלקוחות' : undefined} count={today.length ? rest.length : undefined}>
                  {rest.map((l, i) => (
                    <LeadRow key={l.id} lead={l} onStage={setPicking} busy={savingId === l.id} last={i === rest.length - 1} />
                  ))}
                </Section>
              ) : null}

              {!shown ? (
                <Text variant="bodySmall" color={colors.inkMuted} align="center" style={{ paddingVertical: space.xl }}>
                  {term ? `אין לקוח שמתאים ל״${term}״.` : filter === 'closed' ? 'אין עדיין לקוחות סגורים.' : 'אין לקוחות פעילים כרגע.'}
                </Text>
              ) : null}
            </View>
          )}
        </View>
      </ScrollView>

      {adding ? <AddLeadSheet onClose={() => setAdding(false)} onCreated={(l) => void created(l)} /> : null}
      <FindCoupleSheet visible={finding} onClose={() => setFinding(false)} />
      {contracting ? <NewContractSheet visible onClose={() => setContracting(false)} /> : null}
      <StagePicker lead={picking} onClose={() => setPicking(null)} onPick={(s) => picking && setStatus(picking, s)} />
      {booked.element}
    </SafeAreaView>
  );
}

/** "קבלה אחת" / "3 קבלות" / "אין קבלות". */
function countText(n: number, one: string, many: string) {
  if (n === 0) return `אין ${many}`;
  return n === 1 ? one : `${n} ${many}`;
}

function QuickAction({ icon, label, onPress, primary }: { icon: IconName; label: string; onPress: () => void; primary?: boolean }) {
  return (
    <PressableScale scaleTo={0.96} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.action}>
      <View style={[styles.actionIcon, primary && { backgroundColor: colors.accent }]}>
        <Feather name={icon} size={18} color={primary ? colors.inverse : colors.accent} />
      </View>
      <Text variant="caption" align="center" numberOfLines={2} color={colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
        {label}
      </Text>
    </PressableScale>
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  scroll: { alignItems: 'center', paddingBottom: space.xxxl },
  column: { width: '100%', maxWidth: 880, padding: space.lg, gap: space.lg },
  actions: { flexDirection: 'row', gap: space.sm },
  action: {
    flex: 1,
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.xs,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    ...shadow.sm,
  },
  actionIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  docs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.offWhite,
    borderWidth: hairline,
    borderColor: colors.line,
  },
  docsIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSoft },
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
