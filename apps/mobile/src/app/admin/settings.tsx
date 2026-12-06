import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { formatAgorot, premiumTemplateName, type AdminPremiumSalesDTO, type AppSettingsDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { GoogleLinkRow } from '@/components/SocialButtons';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { Card, Divider, SectionTitle, type IconName } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDate } from '@/lib/dates';
import { useApiMutation, useApiQuery } from '@/lib/query';
import { useAuthProviders } from '@/lib/social';
import { colors, radius, space } from '@/theme/tokens';

const KEY = ['admin-settings'];

/**
 * Platform settings: the service fee on gifts (SOON's revenue on the wedding site); the animated
 * invitation price and its sales; the admin's Google link;
 * testing tools that reset all couples / all vendors and restore the demo data.
 */
export default function AdminSettings() {
  const q = useApiQuery<AppSettingsDTO>(KEY, '/api/admin/settings');
  const m = useApiMutation<AppSettingsDTO>({ setData: KEY });
  const providers = useAuthProviders();
  const [pct, setPct] = useState<string | null>(null);
  const value = pct ?? (q.data ? String(q.data.giftFeeBps / 100) : '');
  const bps = Math.round(Number(value) * 100);
  const valid = Number.isFinite(bps) && bps >= 0 && bps <= 2000;

  return (
    <Screen edges={[]} title="הגדרות" subtitle="הגדרות הפלטפורמה" maxWidth={960}>
      <Card style={{ gap: space.md }}>
        <SectionTitle>עמלה על מתנות</SectionTitle>
        <Text variant="bodySmall" color={colors.inkSoft}>
          דמי השירות שהאורח משלם מעל סכום המתנה. הזוג מקבל את מלוא סכום המתנה.
        </Text>
        <View style={{ maxWidth: 200 }}>
          <TextField label="אחוז (0–20)" ltr keyboardType="decimal-pad" value={value} onChangeText={setPct} />
        </View>
        {valid ? (
          <Text variant="caption" color={colors.inkMuted}>{`לדוגמה: מתנה של ₪500 → האורח משלם ₪${(500 * (1 + bps / 10_000)).toFixed(2)}`}</Text>
        ) : (
          <Text variant="caption" color={colors.danger}>
            ערך בין 0 ל־20
          </Text>
        )}
        <Button
          label="שמירה"
          loading={m.isPending}
          disabled={!valid || pct == null}
          onPress={() =>
            m.mutate(
              { path: '/api/admin/settings', method: 'PUT', json: { giftFeeBps: bps } },
              { onSuccess: () => (setPct(null), notify('נשמר')), onError: (e) => notify('השמירה נכשלה', errorMessage(e)) },
            )
          }
          style={{ alignSelf: 'flex-start' }}
        />
      </Card>
      <PremiumSiteSettings />
      {providers.includes('google') ? (
        <Card style={{ gap: space.sm }}>
          <SectionTitle>החשבון שלי</SectionTitle>
          <GoogleLinkRow path="/admin/settings" />
        </Card>
      ) : null}
      <TestingTools />
    </Screen>
  );
}

// ---------- animated invitation: price and sales ----------
const SALES_KEY = ['admin-premium-sales'];

function PremiumSiteSettings() {
  const q = useApiQuery<AppSettingsDTO>(KEY, '/api/admin/settings');
  const sales = useApiQuery<AdminPremiumSalesDTO>(SALES_KEY, '/api/admin/premium-sites');
  const m = useApiMutation<AppSettingsDTO>({ setData: KEY });
  const [price, setPrice] = useState<string | null>(null);
  const value = price ?? (q.data ? String(q.data.premiumSitePriceAgorot / 100) : '');
  const agorot = Math.round(Number(value) * 100);
  const valid = Number.isFinite(agorot) && agorot >= 1_00 && agorot <= 10_000_00;
  const s = sales.data;

  return (
    <Card style={{ gap: space.md }}>
      <SectionTitle>הזמנה באנימציה</SectionTitle>
      <Text variant="bodySmall" color={colors.inkSoft}>
        תשלום חד־פעמי של הזוג. אחרי הרכישה הזוג יכול להחליף בין כל העיצובים.
      </Text>
      <View style={{ maxWidth: 200 }}>
        <TextField label="מחיר בשקלים" ltr keyboardType="decimal-pad" value={value} onChangeText={setPrice} />
      </View>
      {!valid && value !== '' ? (
        <Text variant="caption" color={colors.danger}>
          מחיר בין ₪1 ל־₪10,000
        </Text>
      ) : null}
      <Button
        label="שמירה"
        loading={m.isPending}
        disabled={!valid || price == null}
        onPress={() =>
          m.mutate(
            { path: '/api/admin/settings', method: 'PUT', json: { premiumSitePriceAgorot: agorot } },
            { onSuccess: () => (setPrice(null), notify('נשמר')), onError: (e) => notify('השמירה נכשלה', errorMessage(e)) },
          )
        }
        style={{ alignSelf: 'flex-start' }}
      />
      <Divider />
      <Text variant="h3">{s ? `מכירות: ${s.count} · סה״כ ${formatAgorot(s.totalAgorot)}` : 'מכירות'}</Text>
      {sales.isError ? (
        <Text variant="bodySmall" color={colors.danger}>
          {errorMessage(sales.error, 'לא הצלחנו לטעון את המכירות')}
        </Text>
      ) : s && !s.sales.length ? (
        <Text variant="bodySmall" color={colors.inkMuted}>
          עוד אין מכירות.
        </Text>
      ) : null}
      {s?.sales.slice(0, 50).map((x) => (
        <View key={x.id} style={styles.saleRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body">{x.names}</Text>
            <Text variant="caption" color={colors.inkMuted}>
              {[formatDate(x.paidAt), premiumTemplateName(x.templateId)].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Text variant="label" color={colors.success}>
            {formatAgorot(x.amountAgorot)}
          </Text>
        </View>
      ))}
    </Card>
  );
}

// ---------- testing tools (data reset) ----------
type ResetStatus = { demoTools: boolean; coupleUsers: number; weddings: number; vendorUsers: number; vendors: number };
type ResetResult = { ok: true; deleted: Record<string, number> };
type ResetAction = 'couples' | 'vendors' | 'demo';

const RESET_KEY = ['admin-reset'];
/** Admin lists that change after a reset. */
const AFTER_RESET = [RESET_KEY, ['admin-users'], ['admin-couples'], SALES_KEY];

const COUNT_LABELS: Record<string, string> = {
  users: 'משתמשים',
  weddings: 'חתונות',
  vendors: 'עסקים',
  guests: 'אורחים',
  tasks: 'משימות',
  budget_items: 'שורות תקציב',
  saved_vendors: 'ספקים שמורים',
  boards: 'לוחות השראה',
  sites: 'אתרי חתונה',
  gifts: 'מתנות',
  premium_sites: 'רכישות הזמנה באנימציה',
  media: 'תמונות',
  packages: 'חבילות',
  faqs: 'שאלות נפוצות',
  conversations: 'שיחות',
  messages: 'הודעות',
  couple_chats: "צ'אטים בין זוגות",
  reviews: 'ביקורות',
  leads: 'לידים',
  calendar_entries: 'רשומות יומן',
  documents: 'מסמכים',
  expenses: 'הוצאות',
  charges: 'חיובים',
  sessions: 'חיבורים',
};

/** "12 משתמשים · 6 חתונות · 40 אורחים" (kinds with zero rows are left out). */
function countsLine(deleted: Record<string, number>) {
  const parts = Object.entries(deleted)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n.toLocaleString('he-IL')} ${COUNT_LABELS[k] ?? k}`);
  return parts.length ? parts.join(' · ') : 'לא היו נתונים למחיקה';
}

const UNDO = 'חשבונות מנהל, קטגוריות, תבניות והגדרות לא יימחקו. אי אפשר לבטל את הפעולה.';

/** Reset tools for testing: delete all couples / all vendors, and restore the demo data (DEMO_TOOLS). */
function TestingTools() {
  const qc = useQueryClient();
  const status = useApiQuery<ResetStatus>(RESET_KEY, '/api/admin/reset');
  const [busy, setBusy] = useState<ResetAction | null>(null);
  const s = status.data;

  async function run(action: ResetAction) {
    if (!s || busy) return;
    const dialog =
      action === 'couples'
        ? {
            title: 'למחוק את כל הזוגות?',
            message:
              `יימחקו ${s.coupleUsers} חשבונות זוג ו־${s.weddings} חתונות, עם כל מה ששייך להן: אורחים, משימות, תקציב, ` +
              'ספקים שמורים, לוחות השראה, אתר החתונה, אישורי הגעה, ברכות ומתנות, רכישות ההזמנה באנימציה, שיחות עם ספקים ועם זוגות וביקורות. ' +
              `אצל הספקים יימחקו גם הלידים, שיחות ההתאמה ורשומות היומן של הזוגות האלה.\n\n${UNDO}`,
            label: 'מחיקת כל הזוגות',
          }
        : action === 'vendors'
          ? {
              title: 'למחוק את כל הספקים?',
              message:
                `יימחקו ${s.vendorUsers} חשבונות ספק ו־${s.vendors} עסקים, עם כל מה ששייך להם: גלריה, חבילות, שאלות נפוצות, ` +
                'יומן וזמינות, לידים, מסמכים והוצאות, שיחות, ביקורות, שמירות של זוגות, מנוי ותשלומים וחיבור ליומן Google. ' +
                `שורות התקציב של הזוגות נשארות עם שם העסק.\n\n${UNDO}`,
              label: 'מחיקת כל הספקים',
            }
          : {
              title: 'לשחזר את נתוני הדמו?',
              message:
                'חשבונות הדמו (@demo.soon) ייווצרו מחדש: זוגות, ספקים, לידים, שיחות וביקורות. ' +
                'נתוני דמו קיימים יימחקו ויוחלפו. חשבונות אחרים לא ישתנו.',
              label: 'שחזור נתוני דמו',
            };
    if (!(await confirm(dialog.title, dialog.message, dialog.label, { destructive: true }))) return;
    setBusy(action);
    try {
      const body = { method: 'POST', json: { confirm: 'RESET' } };
      if (action === 'demo') {
        await api('/api/admin/reset/demo', body);
        notify('נתוני הדמו שוחזרו', 'חשבונות הדמו נוצרו מחדש. סיסמה: demo1234');
      } else {
        const res = await api<ResetResult>(`/api/admin/reset/${action}`, body);
        notify(action === 'couples' ? 'כל הזוגות נמחקו' : 'כל הספקים נמחקו', countsLine(res.deleted));
      }
      await Promise.all(AFTER_RESET.map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (e) {
      notify('הפעולה נכשלה', errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const tools: { action: ResetAction; title: string; body: string; label: string; icon: IconName }[] = [
    {
      action: 'couples',
      title: 'איפוס זוגות',
      body: s ? `${s.coupleUsers} חשבונות זוג · ${s.weddings} חתונות` : '',
      label: 'איפוס זוגות',
      icon: 'heart',
    },
    {
      action: 'vendors',
      title: 'איפוס ספקים',
      body: s ? `${s.vendorUsers} חשבונות ספק · ${s.vendors} עסקים` : '',
      label: 'איפוס ספקים',
      icon: 'briefcase',
    },
  ];
  if (s?.demoTools) {
    tools.push({
      action: 'demo',
      title: 'שחזור נתוני דמו',
      body: 'יוצר מחדש את זוגות וספקי הדמו אחרי איפוס.',
      label: 'שחזור נתוני דמו',
      icon: 'rotate-ccw',
    });
  }

  return (
    <Card style={{ gap: space.md }}>
      <SectionTitle eyebrow="לסביבת בדיקות">כלי בדיקה</SectionTitle>
      <View style={styles.warning}>
        <Feather name="alert-triangle" size={18} color={colors.danger} />
        <Text variant="bodySmall" color={colors.danger} style={{ flex: 1 }}>
          הפעולות כאן מוחקות נתונים לצמיתות מכל הפלטפורמה. חשבונות מנהל לא נמחקים. קבצים שהועלו לאחסון לא נמחקים.
        </Text>
      </View>
      {status.isError ? (
        <Text variant="bodySmall" color={colors.danger}>
          {errorMessage(status.error, 'לא הצלחנו לטעון את מצב הנתונים')}
        </Text>
      ) : null}
      {tools.map((t, i) => (
        <View key={t.action} style={{ gap: space.md }}>
          {i > 0 ? <Divider /> : null}
          <View style={styles.tool}>
            <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
              <Text variant="h3">{t.title}</Text>
              {t.body ? (
                <Text variant="bodySmall" color={colors.inkSoft}>
                  {t.body}
                </Text>
              ) : null}
            </View>
            <Button
              label={t.label}
              icon={t.icon}
              variant="outline"
              size="sm"
              loading={busy === t.action}
              disabled={!s || (busy != null && busy !== t.action)}
              onPress={() => void run(t.action)}
              style={t.action === 'demo' ? undefined : { borderColor: colors.danger }}
            />
          </View>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  warning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  tool: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md },
  saleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
