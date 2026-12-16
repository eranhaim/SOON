import Feather from '@expo/vector-icons/Feather';
import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { addMonths, formatAgorot, todayIso, type FinanceDTO, type FinancePayment, type VendorStatsDTO, type VendorWeekStat } from '@soon/shared';

import { BarChart } from '@/components/BarChart';
import { Button } from '@/components/Button';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { Chip, ChipGroup, EmptyState } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { formatDayDots } from '@/lib/dates';
import { keys, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

type Range = 'month' | 'quarter' | 'year';
const RANGES: { key: Range; label: string; weeks: number }[] = [
  { key: 'month', label: 'החודש', weeks: 5 },
  { key: 'quarter', label: '3 חודשים', weeks: 13 },
  { key: 'year', label: 'השנה', weeks: 52 },
];

function rangeOf(r: Range) {
  const today = todayIso();
  if (r === 'month') return { from: `${today.slice(0, 7)}-01`, to: lastDay(today) };
  if (r === 'quarter') return { from: `${addMonths(today, -2).slice(0, 7)}-01`, to: lastDay(today) };
  return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
}
function lastDay(iso: string) {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
const MONTHS = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];

type Metric = Exclude<keyof VendorWeekStat, 'weekStart'>;
const METRICS: { key: Metric; label: string; hint: string }[] = [
  { key: 'views', label: 'צפיות', hint: 'צפיות בעמוד העסק' },
  { key: 'saves', label: 'שמירות', hint: 'זוגות ששמרו את העסק' },
  { key: 'inquiries', label: 'פניות', hint: 'פניות ולקוחות חדשים' },
  { key: 'deals', label: 'עסקאות', hint: 'עסקאות שנסגרו' },
];

/**
 * Income and business numbers on one page: what came in and what is still due, and how the
 * business page turns views into inquiries and deals. Receipts, expenses and contracts live in
 * "my documents" (/vendor/documents); the old tabs here redirect there.
 */
export default function Finance() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [range, setRange] = useState<Range>('year');
  const r = rangeOf(range);
  const weeks = RANGES.find((x) => x.key === range)!.weeks;
  // Old links to the expenses / documents tabs now open "my documents".
  const moved = params.tab === 'expenses' ? 'expenses' : params.tab === 'documents' ? 'docs' : null;
  const finance = useApiQuery<FinanceDTO>(keys.finance(r.from, r.to), moved ? null : `/api/vendors/me/finance?from=${r.from}&to=${r.to}`);
  const stats = useApiQuery<VendorStatsDTO>(keys.stats(weeks), moved ? null : `/api/vendors/me/stats?weeks=${weeks}`);

  if (moved) return <Redirect href={`/vendor/documents?tab=${moved}` as Href} />;

  return (
    <Screen
      back
      backTo="/vendor/business"
      title="הכנסות ונתונים"
      subtitle="כמה נכנס, כמה עוד צפוי, ואיך העסק מתקדם"
      refreshing={finance.isRefetching || stats.isRefetching}
      onRefresh={() => {
        finance.refetch();
        stats.refetch();
      }}>
      <ChipGroup>
        {RANGES.map((x) => (
          <Chip key={x.key} label={x.label} selected={range === x.key} onPress={() => setRange(x.key)} />
        ))}
      </ChipGroup>

      {finance.isPending ? (
        <Loading />
      ) : finance.isError ? (
        <EmptyState
          icon="wifi-off"
          title="לא הצלחנו לטעון את ההכנסות"
          body={errorMessage(finance.error)}
          action={<Button label="נסו שוב" variant="outline" onPress={() => finance.refetch()} />}
        />
      ) : (
        <Money f={finance.data} />
      )}

      <DocumentsLink />

      {stats.isPending ? <Loading /> : stats.data ? <Activity s={stats.data} weeks={weeks} /> : null}

      {finance.data ? <Payments f={finance.data} /> : null}
    </Screen>
  );
}

// ---------------- money ----------------

function Money({ f }: { f: FinanceDTO }) {
  const { width } = useWindowDimensions();
  const profit = f.collectedAgorot - f.expensesAgorot;
  return (
    <View style={{ gap: space.xl }}>
      <View style={styles.hero}>
        <Text variant="eyebrow" color="rgba(255,255,255,0.6)">
          נגבה בפועל
        </Text>
        <Text style={styles.heroNum}>{formatAgorot(f.collectedAgorot)}</Text>
        <View style={styles.heroRow}>
          <HeroStat label="עוד צפוי להיכנס" value={formatAgorot(f.expectedAgorot)} />
          <HeroStat label="הוצאות" value={formatAgorot(f.expensesAgorot)} />
          <HeroStat label="רווח (נגבה פחות הוצאות)" value={formatAgorot(profit)} />
        </View>
      </View>

      {f.months.length > 1 ? (
        <View style={{ gap: space.sm }}>
          <Text variant="h2">גבייה לפי חודש</Text>
          <BarChart
            values={f.months.map((m) => Math.round(m.collected / 100))}
            labels={f.months.map((m) => MONTHS[Number(m.month.slice(5, 7)) - 1]!)}
            width={Math.min(width, 720) - space.lg * 2}
            height={160}
          />
        </View>
      ) : null}
    </View>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="caption" color="rgba(255,255,255,0.6)">
        {label}
      </Text>
      <Text style={{ fontFamily: fonts.display, fontSize: 17, color: colors.inverse }}>{value}</Text>
    </View>
  );
}

function DocumentsLink() {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/vendor/documents' as Href)}
      style={({ pressed }) => [styles.docs, pressed && { opacity: 0.85 }]}>
      <View style={styles.docsIcon}>
        <Feather name="folder" size={18} color={colors.ink} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
          המסמכים שלי
        </Text>
        <Text variant="caption" color={colors.inkSoft}>
          קבלות, הוצאות עם צילום, חוזים, וייצוא לרואה החשבון
        </Text>
      </View>
      <Feather name="chevron-left" size={18} color={colors.inkMuted} />
    </Pressable>
  );
}

// ---------------- business page activity ----------------

function Activity({ s, weeks }: { s: VendorStatsDTO; weeks: number }) {
  const { width } = useWindowDimensions();
  const [metric, setMetric] = useState<Metric>('views');
  const current = METRICS.find((m) => m.key === metric)!;
  const values = s.weeks.map((w) => w[metric]);
  const last = values[values.length - 1] ?? 0;
  const prev = values[values.length - 2] ?? 0;
  const delta = prev ? Math.round(((last - prev) / prev) * 100) : null;

  return (
    <View style={{ gap: space.md }}>
      <View style={{ gap: 2 }}>
        <Text variant="h2">פעילות בעמוד העסק</Text>
        <Text variant="caption" color={colors.inkMuted}>{`${weeks} השבועות האחרונים · נמדד באפליקציה`}</Text>
      </View>

      <View style={styles.totals}>
        {METRICS.map((m, i) => (
          <View key={m.key} style={[styles.total, i % 2 === 1 && styles.totalSide, i >= 2 && styles.totalTop]}>
            <Text style={styles.totalNum}>{s.totals[m.key].toLocaleString('he-IL')}</Text>
            <Text variant="caption" color={colors.inkSoft}>
              {m.hint}
            </Text>
          </View>
        ))}
      </View>

      <View style={styles.conv}>
        <Conversion label="מצפייה לפנייה" value={s.viewToInquiry} detail={`${s.totals.inquiries} פניות מתוך ${s.totals.views.toLocaleString('he-IL')} צפיות`} />
        <View style={styles.convRule} />
        <Conversion label="מפנייה לעסקה" value={s.inquiryToDeal} detail={`${s.totals.deals} עסקאות מתוך ${s.totals.inquiries} פניות`} />
      </View>

      <ChipGroup>
        {METRICS.map((m) => (
          <Chip key={m.key} label={m.label} selected={metric === m.key} onPress={() => setMetric(m.key)} />
        ))}
      </ChipGroup>
      <View style={styles.chartHead}>
        <Text variant="h3" style={{ flex: 1 }}>
          {current.hint}
        </Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.lastNum}>{last.toLocaleString('he-IL')}</Text>
          <Text variant="caption" color={colors.inkMuted}>
            {delta == null ? 'השבוע' : `השבוע · ${delta >= 0 ? '+' : ''}${delta}% משבוע שעבר`}
          </Text>
        </View>
      </View>
      <BarChart
        values={values}
        labels={s.weeks.map((w) => `${w.weekStart.slice(8, 10)}.${w.weekStart.slice(5, 7)}`)}
        width={Math.min(width, 720) - space.lg * 2}
      />
      <Text variant="caption" color={colors.inkMuted}>
        כל עמודה היא שבוע (ראשון עד שבת). העמודה השחורה היא השבוע הנוכחי.
      </Text>
    </View>
  );
}

function Conversion({ label, value, detail }: { label: string; value: number | null; detail: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text variant="eyebrow" color={colors.gold}>
        {label}
      </Text>
      <Text style={styles.convNum}>{value == null ? '—' : `${value}%`}</Text>
      <Text variant="caption" color={colors.inkSoft}>
        {detail}
      </Text>
    </View>
  );
}

// ---------------- payments ----------------

function Payments({ f }: { f: FinanceDTO }) {
  return (
    <View style={{ gap: space.xl }}>
      <Block title="מקדמות ותשלומים שהתקבלו" empty="אין תשלומים שהתקבלו בתקופה.">
        {f.deposits.map((p) => (
          <PaymentRow key={p.id} p={p} date={p.paidAt ? formatDayDots(p.paidAt.slice(0, 10)) : ''} />
        ))}
      </Block>

      <Block title="תשלומים עתידיים לפי אירוע" empty="אין תשלומים פתוחים.">
        {f.upcoming.map((p) => (
          <PaymentRow key={p.id} p={p} date={p.dueDate ? `לתשלום עד ${formatDayDots(p.dueDate)}` : 'ללא מועד'} open />
        ))}
      </Block>

      <Block title="יתרות לתשלום לפי עסקה" empty="אין יתרות פתוחות.">
        {f.balances.map((b) => (
          <Pressable key={b.leadId} onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: b.leadId } })} style={styles.row}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
                {b.clientName}
              </Text>
              <Text variant="caption" color={colors.inkMuted}>
                {`${b.eventDate ? formatDayDots(b.eventDate) : ''} · שולם ${formatAgorot(b.paidAgorot)} מתוך ${formatAgorot(b.totalAgorot)}`}
              </Text>
            </View>
            <Text style={styles.amount}>{formatAgorot(b.totalAgorot - b.paidAgorot)}</Text>
          </Pressable>
        ))}
      </Block>
    </View>
  );
}

function PaymentRow({ p, date, open }: { p: FinancePayment; date: string; open?: boolean }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/vendor/lead/[id]', params: { id: p.leadId } })} style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
          {`${p.clientName} · ${p.title}`}
        </Text>
        <Text variant="caption" color={colors.inkMuted}>
          {[date, p.eventDate ? `אירוע ${formatDayDots(p.eventDate)}` : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Text style={[styles.amount, open && { color: colors.inkSoft }]}>{formatAgorot(p.amountAgorot)}</Text>
    </Pressable>
  );
}

function Block({ title, empty, children }: { title: string; empty: string; children: React.ReactNode[] }) {
  return (
    <View>
      <View style={styles.blockHead}>
        <Text variant="h3" style={{ fontFamily: fonts.displayMedium, fontSize: 19 }}>
          {title}
        </Text>
      </View>
      {children.length ? (
        children
      ) : (
        <Text variant="bodySmall" color={colors.inkMuted} style={{ paddingVertical: space.md }}>
          {empty}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.lg, ...shadow.md, backgroundColor: colors.night, padding: space.lg, gap: space.sm },
  heroNum: { fontFamily: fonts.display, fontSize: 38, lineHeight: 46, color: colors.inverse },
  heroRow: { flexDirection: 'row', gap: space.md, marginTop: space.sm },
  docs: { borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  docsIcon: { borderRadius: radius.md, width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSoft },
  totals: { borderRadius: radius.lg, overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap', borderWidth: 1, borderColor: colors.line },
  total: { width: '50%', padding: space.md, gap: 2 },
  totalSide: { borderRightWidth: 1, borderRightColor: colors.line },
  totalTop: { borderTopWidth: 1, borderTopColor: colors.line },
  totalNum: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, color: colors.ink },
  conv: { borderRadius: radius.lg, flexDirection: 'row', gap: space.md, padding: space.lg, backgroundColor: colors.offWhite },
  convRule: { width: 1, backgroundColor: colors.line },
  convNum: { fontFamily: fonts.display, fontSize: 34, lineHeight: 42, color: colors.ink },
  chartHead: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  lastNum: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, color: colors.ink },
  blockHead: { paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  amount: { fontFamily: fonts.display, fontSize: 17, color: colors.ink },
});
