import Feather from '@expo/vector-icons/Feather';
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, View } from 'react-native';

import {
  agorotToShekelsInput,
  CONTRACT_STATUS_LABELS,
  DOCUMENT_KINDS,
  EXPENSE_CATEGORIES,
  formatAgorot,
  shekelsToAgorot,
  todayIso,
  type ClientDocumentDTO,
  type ContractListItem,
  type DocumentKind,
  type ExpenseCategory,
  type ExpenseDTO,
  type VendorAccountDTO,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { ContractStatusPill } from '@/components/contracts/StatusPill';
import { DateField } from '@/components/DateField';
import { Loading, Screen } from '@/components/Screen';
import { Segmented } from '@/components/Segmented';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { Chip, ChipGroup, EmptyState, ListRow } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDate, formatDateTime, formatDay, formatDayDots, formatMonth } from '@/lib/dates';
import {
  autoTarget,
  docKeys,
  docNumber,
  downloadFile,
  isFuture,
  kindLabel,
  periodLabel,
  periodRange,
  shiftPeriod,
  thisMonth,
  type Period,
} from '@/lib/documents';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { uploadFile, uploadImage } from '@/lib/upload';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

type Tab = 'docs' | 'expenses' | 'contracts';
const TABS: { key: Tab; label: string }[] = [
  { key: 'docs', label: 'קבלות ומסמכים' },
  { key: 'expenses', label: 'הוצאות' },
  { key: 'contracts', label: 'חוזים' },
];
const catLabel = (k: string) => EXPENSE_CATEGORIES.find((c) => c.key === k)?.label ?? k;
const isPdf = (url: string) => /\.pdf($|\?)/i.test(url);
const open = (href: string) => router.push(href as Href);

/** Rows already sorted newest first, cut into months. */
function byMonth<T>(rows: T[], date: (r: T) => string) {
  const groups: { month: string; rows: T[] }[] = [];
  for (const r of rows) {
    const month = date(r).slice(0, 7);
    const last = groups[groups.length - 1];
    if (last?.month === month) last.rows.push(r);
    else groups.push({ month, rows: [r] });
  }
  return groups;
}

/**
 * "My documents": everything for the books in one place, like a receipts app. Receipts and other
 * documents issued to clients, business expenses with their scans, and contracts, by month.
 * Every new receipt and scan goes to the accountant automatically (settings).
 */
export default function MyDocuments() {
  const params = useLocalSearchParams<{ tab?: string; period?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'expenses' || params.tab === 'contracts' ? params.tab : 'docs');
  const [period, setPeriod] = useState<Period>(params.period && /^\d{4}(-\d{2})?$/.test(params.period) ? params.period : thisMonth());
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [expense, setExpense] = useState<ExpenseState>(null);
  const { from, to } = periodRange(period);

  const account = useApiQuery<VendorAccountDTO>(keys.account, '/api/vendors/me/account');
  const docs = useApiQuery<ClientDocumentDTO[]>(docKeys.list(from, to), `/api/vendors/me/documents?from=${from}&to=${to}`);
  const expenses = useApiQuery<ExpenseDTO[]>(docKeys.expenses(from, to), `/api/vendors/me/expenses?from=${from}&to=${to}`);
  const acc = account.data;

  const summary = useMemo(() => {
    const d = docs.data ?? [];
    const e = expenses.data ?? [];
    const receipts = d.filter((x) => x.kind === 'receipt' && !x.cancelledAt);
    const income = receipts.reduce((a, x) => a + x.amountAgorot, 0);
    const spent = e.reduce((a, x) => a + x.amountAgorot, 0);
    return { income, spent, receipts: receipts.length, others: d.filter((x) => x.kind !== 'receipt' && !x.cancelledAt).length, expenses: e.length };
  }, [docs.data, expenses.data]);

  const yearMode = period.length === 4;
  const nextDisabled = isFuture(shiftPeriod(period, 1));
  // "+ expense": the camera / file picker first, like a receipts app. On the web the picker must
  // open inside the tap, so the form opens with it; native opens the form after the pick.
  const newExpense = () => {
    const edit = emptyExpense(period);
    const picking = pickScan();
    if (Platform.OS === 'web') setExpense({ edit, picking });
    else void picking.then((a) => setExpense({ edit, picking: Promise.resolve(a) }));
  };

  return (
    <Screen
      back
      backTo="/vendor/business"
      title="המסמכים שלי"
      subtitle="קבלות, הוצאות וחוזים, מסודרים לפי חודש"
      refreshing={docs.isRefetching || expenses.isRefetching}
      onRefresh={() => {
        docs.refetch();
        expenses.refetch();
        account.refetch();
      }}>
      <AccountantRow acc={acc} />

      {/* Period */}
      <View style={styles.periodBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={yearMode ? 'השנה הקודמת' : 'החודש הקודם'}
          hitSlop={10}
          onPress={() => setPeriod(shiftPeriod(period, -1))}
          style={styles.arrow}>
          <Feather name="chevron-right" size={20} color={colors.ink} />
        </Pressable>
        <Text style={styles.periodLabel}>{periodLabel(period)}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={yearMode ? 'השנה הבאה' : 'החודש הבא'}
          hitSlop={10}
          disabled={nextDisabled}
          onPress={() => setPeriod(shiftPeriod(period, 1))}
          style={[styles.arrow, nextDisabled && { opacity: 0.3 }]}>
          <Feather name="chevron-left" size={20} color={colors.ink} />
        </Pressable>
        <View style={{ flex: 1 }} />
        <ChipGroup>
          <Chip label="חודש" selected={!yearMode} onPress={() => yearMode && setPeriod(period === todayIso().slice(0, 4) ? thisMonth() : `${period}-12`)} />
          <Chip label="שנה" selected={yearMode} onPress={() => !yearMode && setPeriod(period.slice(0, 4))} />
        </ChipGroup>
      </View>

      {/* Summary */}
      <View style={styles.hero}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Text variant="eyebrow" color="rgba(255,255,255,0.6)" style={{ flex: 1 }}>
            {`סיכום ${periodLabel(period)}`}
          </Text>
          <Button label={yearMode ? 'ייצוא שנתי' : 'ייצוא חודשי'} icon="download" size="sm" variant="light" onPress={() => setExporting(true)} />
        </View>
        {docs.isPending || expenses.isPending ? (
          <Text variant="bodySmall" color="rgba(255,255,255,0.6)">
            טוען…
          </Text>
        ) : (
          <>
            <View style={styles.heroRow}>
              <HeroStat label="הכנסות (קבלות)" value={formatAgorot(summary.income)} />
              <HeroStat label="הוצאות" value={formatAgorot(summary.spent)} />
              <HeroStat label="נטו" value={formatAgorot(summary.income - summary.spent)} strong />
            </View>
            <Text variant="caption" color="rgba(255,255,255,0.6)">
              {[
                `${summary.receipts} קבלות`,
                summary.others ? `${summary.others} מסמכים אחרים` : null,
                `${summary.expenses} הוצאות`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </>
        )}
      </View>

      <View style={styles.actions}>
        <Button label="קבלה חדשה" icon="plus" style={{ flex: 1 }} onPress={() => open('/vendor/document/new?kind=receipt')} />
        <Button label="הוצאה חדשה" icon="camera" variant="outline" style={{ flex: 1 }} onPress={newExpense} />
      </View>

      <Segmented options={TABS} value={tab} onChange={(t) => (setTab(t), setSearch(''))} />
      <TextField
        label="חיפוש"
        placeholder={tab === 'expenses' ? 'תיאור, קטגוריה או הערה' : 'שם הלקוח'}
        value={search}
        onChangeText={setSearch}
        returnKeyType="search"
      />

      {tab === 'docs' ? (
        <DocsList q={docs} search={search.trim()} period={period} />
      ) : tab === 'expenses' ? (
        <ExpensesList q={expenses} search={search.trim()} period={period} onOpen={(e) => setExpense({ view: e })} onNew={newExpense} />
      ) : (
        <Contracts search={search.trim()} />
      )}

      <ExpenseSheet state={expense} setState={setExpense} acc={acc} />
      <ExportSheet visible={exporting} onClose={() => setExporting(false)} period={period} acc={acc} />
    </Screen>
  );
}

// ---------------- header pieces ----------------

function AccountantRow({ acc }: { acc: VendorAccountDTO | undefined }) {
  if (!acc) return null;
  const email = acc.settings.accountantEmail;
  const auto = autoTarget(acc) === 'accountant';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => open('/vendor/settings')}
      style={({ pressed }) => [styles.accountant, pressed && { opacity: 0.85 }]}>
      <Feather name={email ? 'briefcase' : 'user-plus'} size={16} color={email ? colors.ink : colors.accent} />
      {email ? (
        <Text variant="bodySmall" style={{ flex: 1 }} numberOfLines={1}>
          {'רואה החשבון: '}
          <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
            {email}
          </Text>
          <Text variant="bodySmall" color={auto ? colors.success : colors.inkMuted}>
            {auto ? ' · נשלח אוטומטית' : acc.mailAvailable ? ' · שליחה ידנית' : ' · השליחה במייל עוד לא פעילה'}
          </Text>
        </Text>
      ) : (
        <Text variant="bodySmall" color={colors.accent} style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
          הוסיפו מייל רואה חשבון, וכל קבלה והוצאה יגיעו אליו לבד
        </Text>
      )}
      <Feather name="chevron-left" size={16} color={colors.inkMuted} />
    </Pressable>
  );
}

function HeroStat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="caption" color="rgba(255,255,255,0.6)">
        {label}
      </Text>
      <Text style={[styles.heroNum, strong && { color: colors.goldLight }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

function MonthHead({ month, total, show }: { month: string; total: number; show: boolean }) {
  if (!show) return null;
  return (
    <View style={styles.monthHead}>
      <Text variant="h3" style={{ flex: 1, fontFamily: fonts.displayMedium, fontSize: 18 }}>
        {formatMonth(`${month}-01`)}
      </Text>
      <Text variant="caption" color={colors.inkSoft}>
        {formatAgorot(total)}
      </Text>
    </View>
  );
}

function ListError({ error, retry }: { error: Error | null; retry: () => void }) {
  return (
    <EmptyState
      icon="wifi-off"
      title="לא הצלחנו לטעון"
      body={errorMessage(error)}
      action={<Button label="נסו שוב" variant="outline" onPress={retry} />}
    />
  );
}

// ---------------- receipts and documents ----------------

type ListQuery<T> = { data?: T; isPending: boolean; isError: boolean; error: Error | null; refetch: () => unknown };

function DocsList({ q, search, period }: { q: ListQuery<ClientDocumentDTO[]>; search: string; period: Period }) {
  const [kind, setKind] = useState<DocumentKind | null>(null);
  if (q.isPending) return <Loading />;
  if (q.isError) return <ListError error={q.error} retry={() => q.refetch()} />;
  const all = q.data ?? [];
  const rows = all.filter(
    (d) =>
      (!kind || d.kind === kind) &&
      (!search || d.clientName.includes(search) || d.description.includes(search) || docNumber(d.number).includes(search)),
  );
  const groups = byMonth(rows, (d) => d.issuedOn);

  return (
    <View style={{ gap: space.md }}>
      {all.some((d) => d.kind !== 'receipt') ? (
        <ChipGroup>
          <Chip label="הכל" selected={!kind} onPress={() => setKind(null)} />
          {DOCUMENT_KINDS.map((k) => (
            <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
          ))}
        </ChipGroup>
      ) : null}
      {rows.length === 0 ? (
        all.length && (search || kind) ? (
          <EmptyState icon="search" title="לא נמצאו מסמכים" body="נסו שם אחר, או נקו את החיפוש." />
        ) : (
          <EmptyState
            icon="file-text"
            title={`אין קבלות ב${periodLabel(period)}`}
            body="קבלה שתפיקו כאן או מכרטיס הלקוח תישמר כאן עם מספר רץ, ותישלח לרואה החשבון."
            action={<Button label="קבלה חדשה" icon="plus" variant="outline" onPress={() => open('/vendor/document/new?kind=receipt')} />}
          />
        )
      ) : (
        groups.map((g) => (
          <View key={g.month}>
            <MonthHead
              month={g.month}
              show={period.length === 4}
              total={g.rows.filter((d) => d.kind === 'receipt' && !d.cancelledAt).reduce((a, d) => a + d.amountAgorot, 0)}
            />
            {g.rows.map((d) => (
              <DocRow key={d.id} d={d} />
            ))}
          </View>
        ))
      )}
    </View>
  );
}

function DocRow({ d }: { d: ClientDocumentDTO }) {
  const cancelled = Boolean(d.cancelledAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${kindLabel(d.kind)} ${docNumber(d.number)} ${d.clientName}${cancelled ? ' מבוטל' : ''}`}
      onPress={() => router.push({ pathname: '/vendor/document/[id]', params: { id: d.id } } as unknown as Href)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.offWhite }]}>
      <View style={[styles.docBadge, cancelled && { opacity: 0.5 }]}>
        <Text variant="caption" style={{ fontFamily: fonts.bodyMedium }} numberOfLines={1}>
          {kindLabel(d.kind)}
        </Text>
        <Text variant="caption" color={colors.inkMuted}>{`#${docNumber(d.number)}`}</Text>
      </View>
      <View style={{ flex: 1, gap: 2, opacity: cancelled ? 0.5 : 1 }}>
        <Text variant="body" style={{ fontFamily: fonts.bodyMedium }} numberOfLines={1}>
          {d.clientName}
        </Text>
        <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
          {`${formatDayDots(d.issuedOn)} · ${d.description}`}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={[styles.amount, cancelled && styles.struck]}>{formatAgorot(d.amountAgorot)}</Text>
        {cancelled ? (
          <View style={styles.cancelPill}>
            <Text variant="caption" color={colors.danger} style={{ fontFamily: fonts.bodyMedium }}>
              מבוטל
            </Text>
          </View>
        ) : d.emailedAt ? (
          <Feather name="send" size={12} color={colors.inkMuted} accessibilityLabel="נשלח במייל" />
        ) : null}
      </View>
    </Pressable>
  );
}

// ---------------- expenses ----------------

type ExpenseDraft = { id?: string; title: string; amount: string; spentOn: string; category: ExpenseCategory; receiptUrl: string | null; note: string };

/** A new expense dated today, or the period's last day when looking at a past period. */
function emptyExpense(period: Period): ExpenseDraft {
  const { from, to } = periodRange(period);
  const today = todayIso();
  const spentOn = today >= from && today <= to ? today : to < today ? to : today;
  return { title: '', amount: '', spentOn, category: 'equipment', receiptUrl: null, note: '' };
}

function ExpensesList({
  q,
  search,
  period,
  onOpen,
  onNew,
}: {
  q: ListQuery<ExpenseDTO[]>;
  search: string;
  period: Period;
  onOpen: (e: ExpenseDTO) => void;
  onNew: () => void;
}) {
  if (q.isPending) return <Loading />;
  if (q.isError) return <ListError error={q.error} retry={() => q.refetch()} />;
  const all = q.data ?? [];
  const rows = all.filter((e) => !search || e.title.includes(search) || (e.note ?? '').includes(search) || catLabel(e.category).includes(search));
  const total = all.reduce((a, e) => a + e.amountAgorot, 0);
  const byCat = EXPENSE_CATEGORIES.map((c) => ({ ...c, sum: all.filter((e) => e.category === c.key).reduce((a, e) => a + e.amountAgorot, 0) })).filter(
    (c) => c.sum > 0,
  );

  if (!all.length) {
    return (
      <EmptyState
        icon="camera"
        title={`אין הוצאות ב${periodLabel(period)}`}
        body="צלמו כל קבלה על הוצאה של העסק. היא תישמר כאן ותישלח לרואה החשבון."
        action={<Button label="הוצאה (צילום קבלה)" icon="plus" variant="outline" onPress={onNew} />}
      />
    );
  }
  return (
    <View style={{ gap: space.md }}>
      {byCat.length > 1 && !search ? (
        <View style={styles.cats}>
          {byCat.map((c) => (
            <View key={c.key} style={styles.catRow}>
              <Text variant="bodySmall" style={{ flex: 1 }}>
                {c.label}
              </Text>
              <View style={[styles.catBar, { width: `${Math.max(4, (c.sum / total) * 45)}%` }]} />
              <Text variant="bodySmall" style={{ width: 86, textAlign: 'left' }}>
                {formatAgorot(c.sum)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState icon="search" title="לא נמצאו הוצאות" body="נסו מילה אחרת, או נקו את החיפוש." />
      ) : (
        byMonth(rows, (e) => e.spentOn).map((g) => (
          <View key={g.month}>
            <MonthHead month={g.month} show={period.length === 4} total={g.rows.reduce((a, e) => a + e.amountAgorot, 0)} />
            {g.rows.map((e) => (
              <Pressable
                key={e.id}
                accessibilityRole="button"
                onPress={() => onOpen(e)}
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.offWhite }]}>
                <View style={styles.scanIcon}>
                  <Feather name={e.receiptUrl ? (isPdf(e.receiptUrl) ? 'file-text' : 'image') : 'minus'} size={16} color={e.receiptUrl ? colors.ink : colors.stoneDeep} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="body" style={{ fontFamily: fonts.bodyMedium }} numberOfLines={1}>
                    {e.title}
                  </Text>
                  <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
                    {[formatDayDots(e.spentOn), catLabel(e.category), e.receiptUrl ? null : 'בלי צילום'].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text style={styles.amount}>{formatAgorot(e.amountAgorot)}</Text>
              </Pressable>
            ))}
          </View>
        ))
      )}
    </View>
  );
}

type Scan = { uri: string; mimeType?: string | null };
type ExpenseState = { view?: ExpenseDTO; edit?: ExpenseDraft; picking?: Promise<Scan | null> } | null;

/** The camera / gallery / files picker for a receipt scan (image or PDF). Null if cancelled. */
async function pickScan(): Promise<Scan | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'], copyToCacheDirectory: true });
  return res.canceled ? null : (res.assets[0] ?? null);
}
const uploadScan = (a: Scan) =>
  a.mimeType === 'application/pdf' ? uploadFile(a.uri, 'vendor-receipt', 'application/pdf') : uploadImage(a.uri, 'vendor-receipt');

const toForm = (e: ExpenseDTO): ExpenseDraft => ({
  id: e.id,
  title: e.title,
  amount: agorotToShekelsInput(e.amountAgorot),
  spentOn: e.spentOn,
  category: e.category,
  receiptUrl: e.receiptUrl,
  note: e.note ?? '',
});

/** An expense opens as a receipt to look at; "עריכה" turns the same sheet into the form. */
function ExpenseSheet({ state, setState, acc }: { state: ExpenseState; setState: (s: ExpenseState) => void; acc: VendorAccountDTO | undefined }) {
  const m = useApiMutation<ExpenseDTO>({ invalidate: [keys.expensesAll, keys.financeAll] });
  const mail = useApiMutation<{ ok: true }>({ invalidate: [keys.expensesAll] });
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [errors, setErrors] = useState<{ title?: string; amount?: string; form?: string }>({});
  const [uploading, setUploading] = useState(false);
  const [seen, setSeen] = useState<ExpenseState>(null);

  // A new state from the page starts the form from it.
  if (state !== seen) {
    setSeen(state);
    setDraft(state?.edit ?? null);
    setErrors({});
  }

  const view = state?.view;
  const accountant = acc?.mailAvailable ? acc.settings.accountantEmail : null;

  async function attachScan(a: Scan) {
    setUploading(true);
    try {
      const url = await uploadScan(a);
      setDraft((d) => (d ? { ...d, receiptUrl: url } : d));
    } catch (err) {
      notify('ההעלאה נכשלה', errorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  }

  async function attach() {
    const a = await pickScan();
    if (a) await attachScan(a);
  }

  // The scan picked with "+ expense" is uploaded while the vendor types the amount.
  useEffect(() => {
    const picking = state?.picking;
    if (!picking) return;
    let live = true;
    void picking.then((a) => (a && live ? attachScan(a) : undefined));
    return () => {
      live = false;
    };
  }, [state]);

  async function save() {
    if (!draft) return;
    const amount = shekelsToAgorot(draft.amount);
    const e: typeof errors = {};
    if (!draft.title.trim()) e.title = 'כתבו על מה ההוצאה';
    if (!amount) e.amount = 'מלאו סכום';
    setErrors(e);
    if (e.title || e.amount) return;
    const json = { title: draft.title.trim(), amount, spentOn: draft.spentOn, category: draft.category, receiptUrl: draft.receiptUrl, note: draft.note.trim() || null };
    const before = draft.id && view?.id === draft.id ? view.receiptUrl : null;
    try {
      const saved = await m.mutateAsync(draft.id ? { path: `/api/vendors/me/expenses/${draft.id}`, method: 'PATCH', json } : { path: '/api/vendors/me/expenses', json });
      const target = saved.receiptUrl && saved.receiptUrl !== before ? autoTarget(acc) : null;
      notify(
        draft.id ? 'ההוצאה עודכנה' : 'ההוצאה נשמרה ב"המסמכים שלי"',
        target === 'accountant' ? 'צילום הקבלה נשלח לרואה החשבון' : target === 'vendor' ? 'עותק של הצילום נשלח למייל שלכם' : undefined,
        'success',
      );
      setState({ view: saved });
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    }
  }

  async function remove() {
    if (!draft?.id) return;
    if (!(await confirm('למחוק את ההוצאה?', `${draft.title}\nגם צילום הקבלה יימחק.`, 'מחיקה', { destructive: true }))) return;
    try {
      await m.mutateAsync({ path: `/api/vendors/me/expenses/${draft.id}`, method: 'DELETE' });
      notify('ההוצאה נמחקה', undefined, 'success');
      setState(null);
    } catch (err) {
      notify('המחיקה נכשלה', errorMessage(err), 'error');
    }
  }

  async function send(e: ExpenseDTO) {
    try {
      await mail.mutateAsync({ path: `/api/vendors/me/expenses/${e.id}/email`, json: { to: 'accountant' } });
      setState({ view: { ...e, emailedAt: new Date().toISOString() } });
      notify('נשלח לרואה החשבון', accountant ?? undefined, 'success');
    } catch (err) {
      notify('השליחה נכשלה', errorMessage(err), 'error');
    }
  }

  const editing = draft != null;
  return (
    <Sheet
      visible={editing || view != null}
      // Closing the form of a saved expense goes back to the receipt.
      onClose={() => (editing && draft?.id && view ? setDraft(null) : setState(null))}
      eyebrow={editing ? 'הוצאות העסק' : 'הוצאה'}
      title={editing ? (draft.id ? 'עריכת הוצאה' : 'הוצאה חדשה') : (view?.title ?? '')}
      footer={
        editing ? (
          <>
            {draft.id ? <Button variant="ghost" label="מחיקה" style={{ flex: 1 }} onPress={remove} /> : null}
            <Button label="שמירה" icon="check" style={{ flex: 2 }} loading={m.isPending} disabled={uploading} onPress={save} />
          </>
        ) : view ? (
          <>
            {accountant && view.receiptUrl ? (
              <Button
                label={view.emailedAt ? 'שליחה שוב' : 'שליחה לרואה החשבון'}
                icon="send"
                variant="outline"
                style={{ flex: 1 }}
                loading={mail.isPending}
                onPress={() => send(view)}
              />
            ) : null}
            <Button label="עריכה" icon="edit-2" style={{ flex: 1 }} onPress={() => setDraft(toForm(view))} />
          </>
        ) : null
      }>
      {editing ? (
        <>
          <View style={styles.attach}>
            {draft.receiptUrl && !isPdf(draft.receiptUrl) ? (
              <Image source={{ uri: draft.receiptUrl }} style={styles.thumb} resizeMode="cover" />
            ) : (
              <Feather name={draft.receiptUrl ? 'file-text' : 'camera'} size={18} color={colors.ink} />
            )}
            <Text variant="bodySmall" style={{ flex: 1 }}>
              {uploading ? 'מעלים את הצילום…' : draft.receiptUrl ? 'צילום הקבלה מצורף' : 'צילום או קובץ של הקבלה (תמונה / PDF)'}
            </Text>
            <Button
              label={draft.receiptUrl ? 'החלפה' : 'צירוף צילום'}
              size="sm"
              variant={draft.receiptUrl ? 'outline' : 'primary'}
              loading={uploading}
              onPress={attach}
            />
          </View>
          <TextField
            label="תיאור"
            placeholder="למשל: עדשה 85 מ״מ"
            value={draft.title}
            onChangeText={(title) => {
              setDraft({ ...draft, title });
              if (errors.title) setErrors({ ...errors, title: undefined });
            }}
            error={errors.title}
            maxLength={160}
          />
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <View style={{ flex: 1 }}>
              <TextField
                label="סכום (₪)"
                ltr
                keyboardType="decimal-pad"
                value={draft.amount}
                onChangeText={(amount) => {
                  setDraft({ ...draft, amount });
                  if (errors.amount) setErrors({ ...errors, amount: undefined });
                }}
                error={errors.amount}
              />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="תאריך" value={draft.spentOn} onChange={(d) => setDraft({ ...draft, spentOn: d ?? todayIso() })} />
            </View>
          </View>
          <ChipGroup>
            {EXPENSE_CATEGORIES.map((c) => (
              <Chip key={c.key} label={c.label} selected={draft.category === c.key} onPress={() => setDraft({ ...draft, category: c.key })} />
            ))}
          </ChipGroup>
          <TextField label="הערה (לא חובה)" value={draft.note} onChangeText={(note) => setDraft({ ...draft, note })} maxLength={500} />
          {errors.form ? (
            <Text variant="caption" color={colors.danger}>
              {errors.form}
            </Text>
          ) : null}
        </>
      ) : view ? (
        <View style={{ gap: space.md }}>
          <View style={{ gap: 2 }}>
            <Text style={styles.big}>{formatAgorot(view.amountAgorot)}</Text>
            <Text variant="bodySmall" color={colors.inkSoft}>
              {`${formatDay(view.spentOn)} · ${catLabel(view.category)}`}
            </Text>
          </View>
          {view.note ? <Text variant="body">{view.note}</Text> : null}
          {view.receiptUrl ? (
            isPdf(view.receiptUrl) ? (
              <ListRow icon="file-text" label="צילום הקבלה (PDF)" hint="פתיחת הקובץ" onPress={() => WebBrowser.openBrowserAsync(view.receiptUrl!)} />
            ) : (
              <Pressable accessibilityRole="imagebutton" accessibilityLabel="פתיחת צילום הקבלה בגודל מלא" onPress={() => WebBrowser.openBrowserAsync(view.receiptUrl!)}>
                <Image source={{ uri: view.receiptUrl }} style={styles.scan} resizeMode="contain" />
              </Pressable>
            )
          ) : (
            <View style={styles.noScan}>
              <Feather name="camera-off" size={16} color={colors.inkMuted} />
              <Text variant="bodySmall" color={colors.inkSoft} style={{ flex: 1 }}>
                אין צילום קבלה. רואה החשבון צריך אותו, אז צרפו אותו בעריכה.
              </Text>
            </View>
          )}
          {view.receiptUrl ? (
            <Text variant="caption" color={view.emailedAt ? colors.success : colors.inkMuted}>
              {view.emailedAt
                ? `נשלח במייל ${formatDateTime(view.emailedAt)}`
                : accountant
                  ? 'עוד לא נשלח לרואה החשבון'
                  : 'כדי לשלוח לרואה החשבון, הוסיפו את המייל שלו בהגדרות.'}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

// ---------------- contracts ----------------

function Contracts({ search }: { search: string }) {
  const q = useApiQuery<{ items: ContractListItem[] }>([...keys.contracts, 'list', null, ''], '/api/vendors/me/contracts');
  if (q.isPending) return <Loading />;
  if (q.isError) return <ListError error={q.error} retry={() => q.refetch()} />;
  const all = q.data?.items ?? [];
  const rows = all.filter((c) => !search || c.clientName.includes(search) || c.title.includes(search));
  return (
    <View style={{ gap: space.md }}>
      <View style={styles.actions}>
        <Button label="חוזים ותבניות" icon="file-text" variant="outline" size="sm" onPress={() => open('/vendor/contracts')} />
      </View>
      {rows.length === 0 ? (
        <EmptyState
          icon="edit-3"
          title={all.length ? 'לא נמצאו חוזים' : 'עוד אין חוזים'}
          body={all.length ? 'נסו שם אחר, או נקו את החיפוש.' : 'יוצרים חוזה מתבנית, שולחים ללקוח, והוא חותם באפליקציה או בקישור.'}
          action={all.length ? undefined : <Button label="חוזה חדש" icon="plus" variant="outline" onPress={() => open('/vendor/contracts')} />}
        />
      ) : (
        <View>
          <Text variant="caption" color={colors.inkMuted}>
            כל החוזים, מכל התקופות
          </Text>
          {rows.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              onPress={() => open(`/vendor/contracts/${c.id}`)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.offWhite }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="body" style={{ fontFamily: fonts.bodyMedium }} numberOfLines={1}>
                  {c.clientName}
                </Text>
                <Text variant="caption" color={colors.inkMuted} numberOfLines={1}>
                  {[
                    c.title,
                    c.eventDate ? `אירוע ${formatDayDots(c.eventDate)}` : null,
                    c.signedAt ? `נחתם ${formatDate(c.signedAt)}` : c.sentAt ? `נשלח ${formatDate(c.sentAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <View accessibilityLabel={CONTRACT_STATUS_LABELS[c.status]}>
                <ContractStatusPill status={c.status} />
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

// ---------------- export ----------------

function ExportSheet({ visible, onClose, period, acc }: { visible: boolean; onClose: () => void; period: Period; acc: VendorAccountDTO | undefined }) {
  const m = useApiMutation<{ ok: true; to: string | null }>();
  const [busy, setBusy] = useState<'accountant' | 'vendor' | 'csv' | 'zip' | null>(null);
  const label = periodLabel(period);
  const accountant = acc?.settings.accountantEmail ?? null;
  const mine = acc?.settings.documentsEmail ?? acc?.accountEmail ?? null;
  const mailOn = Boolean(acc?.mailAvailable);
  const web = Platform.OS === 'web';

  async function send(to: 'accountant' | 'vendor') {
    setBusy(to);
    try {
      await m.mutateAsync({ path: '/api/vendors/me/documents/export', json: { period, to } });
      notify(
        to === 'accountant' ? 'הסיכום נשלח לרואה החשבון' : 'הסיכום נשלח למייל שלכם',
        to === 'accountant' ? `${accountant}. עותק יגיע גם אליכם, בעוד כמה דקות.` : `${mine}. הוא יגיע בעוד כמה דקות.`,
        'success',
      );
      onClose();
    } catch (err) {
      notify('השליחה נכשלה', errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function download(ext: 'csv' | 'zip') {
    setBusy(ext);
    try {
      await downloadFile(`/api/vendors/me/documents/export.${ext}?period=${period}`, `${ext === 'csv' ? 'סיכום' : 'מסמכים'} ${label}.${ext}`);
    } catch (err) {
      notify('ההורדה נכשלה', errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} eyebrow={period.length === 4 ? 'ייצוא שנתי' : 'ייצוא חודשי'} title={label}>
      <Text variant="bodySmall" color={colors.inkSoft}>
        {`טבלת CSV עם כל הקבלות, המסמכים וההוצאות של ${label}, וקובץ ZIP עם כל קובצי ה־PDF וצילומי הקבלות. מסמכים מבוטלים מסומנים.`}
      </Text>
      <View style={{ gap: space.sm }}>
        {mailOn && accountant ? (
          <Button label="שליחה לרואה החשבון" icon="send" loading={busy === 'accountant'} disabled={busy != null} onPress={() => send('accountant')} />
        ) : null}
        {mailOn && mine ? (
          <Button label="שליחה למייל שלי" icon="mail" variant="outline" loading={busy === 'vendor'} disabled={busy != null} onPress={() => send('vendor')} />
        ) : null}
        {mailOn && accountant ? (
          <Text variant="caption" color={colors.inkMuted}>{`רואה החשבון: ${accountant}`}</Text>
        ) : mailOn ? (
          <ListRow
            icon="user-plus"
            label="הוסיפו מייל רואה חשבון"
            hint="ואז אפשר לשלוח לו את הסיכום בלחיצה"
            onPress={() => {
              onClose();
              open('/vendor/settings');
            }}
          />
        ) : (
          <Text variant="caption" color={colors.inkMuted}>
            השליחה במייל עוד לא פעילה. אפשר להוריד את הקבצים ולשלוח אותם בעצמכם.
          </Text>
        )}
      </View>
      {web ? (
        <View style={{ gap: space.sm }}>
          <Text variant="label">הורדה למחשב</Text>
          <View style={styles.actions}>
            <Button label="טבלה (CSV)" icon="download" variant="soft" style={{ flex: 1 }} loading={busy === 'csv'} disabled={busy != null} onPress={() => download('csv')} />
            <Button label="כל הקבצים (ZIP)" icon="archive" variant="soft" style={{ flex: 1 }} loading={busy === 'zip'} disabled={busy != null} onPress={() => download('zip')} />
          </View>
        </View>
      ) : !mailOn ? (
        <Text variant="caption" color={colors.inkMuted}>
          ההורדה זמינה באתר של SOON, מהמחשב.
        </Text>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  accountant: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.offWhite },
  periodBar: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  arrow: { borderRadius: 18, width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.offWhite },
  periodLabel: { fontFamily: fonts.displayMedium, fontSize: 20, color: colors.ink, minWidth: 120, textAlign: 'center' },
  hero: { borderRadius: radius.lg, ...shadow.md, backgroundColor: colors.night, padding: space.lg, gap: space.md },
  heroRow: { flexDirection: 'row', gap: space.md },
  heroNum: { fontFamily: fonts.display, fontSize: 22, lineHeight: 30, color: colors.inverse },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  monthHead: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingTop: space.md, paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.goldLight },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  amount: { fontFamily: fonts.display, fontSize: 17, color: colors.ink },
  struck: { color: colors.inkMuted, textDecorationLine: 'line-through' },
  cancelPill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1, backgroundColor: colors.dangerSoft },
  docBadge: { width: 84, gap: 2 },
  scanIcon: { borderRadius: radius.sm, width: 36, height: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.offWhite },
  cats: { borderRadius: radius.md, gap: 8, padding: space.md, backgroundColor: colors.offWhite },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  catBar: { borderRadius: 3, height: 6, backgroundColor: colors.accent },
  big: { fontFamily: fonts.display, fontSize: 32, lineHeight: 40, color: colors.ink },
  scan: { borderRadius: radius.md, width: '100%', height: 320, backgroundColor: colors.offWhite },
  noScan: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.offWhite },
  attach: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, backgroundColor: colors.offWhite },
  thumb: { borderRadius: radius.sm, width: 44, height: 44, backgroundColor: colors.line },
});
