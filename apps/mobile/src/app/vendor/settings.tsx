import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  DEFAULT_MATCH_CALLS,
  NOTIFICATION_KINDS,
  vendorSettingsSchema,
  type MatchCallSettings,
  type NotificationKind,
  type VendorAccountDTO,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { DeleteAccountButton } from '@/components/DeleteAccount';
import { resetGuides } from '@/components/GuideHost';
import { LangSwitch } from '@/components/LangSwitch';
import { Loading, Screen } from '@/components/Screen';
import { GoogleLinkRow } from '@/components/SocialButtons';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { TimeSelect } from '@/components/TimeSelect';
import { Chip, ChipGroup } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { notify } from '@/lib/confirm';
import { signOutToStart } from '@/lib/demo';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { useSessionUser } from '@/lib/session';
import { useLinkedAccounts } from '@/lib/social';
import { colors, fonts, space } from '@/theme/tokens';

const DAY_NAMES = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

/** Where issued documents and expense scans are emailed (empty = the account email / no accountant). */
type DocMail = { documentsEmail: string; accountantEmail: string };
const docMailSchema = vendorSettingsSchema.pick({ documentsEmail: true, accountantEmail: true });

/** Vendor settings: notifications, CRM automation, match-call hours, invoice details, account, language. */
export default function Settings() {
  const q = useApiQuery<VendorAccountDTO>(keys.account, '/api/vendors/me/account');
  const m = useApiMutation<VendorAccountDTO>({ setData: keys.account, invalidate: [keys.leads, keys.dashboard] });
  const { user } = useSessionUser();
  const accounts = useLinkedAccounts();
  const [invoice, setInvoice] = useState<{ taxId: string; address: string } | null>(null);
  const [mail, setMail] = useState<DocMail | null>(null);
  const [mailErr, setMailErr] = useState<Partial<DocMail>>({});
  const [pw, setPw] = useState({ current: '', next: '' });
  const [pwBusy, setPwBusy] = useState(false);

  if (q.isPending) return <Loading />;
  const acc = q.data!;
  const inv = invoice ?? { taxId: acc.taxId ?? '', address: acc.businessAddress ?? '' };
  const patch = (json: object) => m.mutate({ path: '/api/vendors/me/settings', method: 'PATCH', json });
  const calls = { ...DEFAULT_MATCH_CALLS, ...(acc.settings.matchCalls ?? {}) };
  const saveCalls = (next: MatchCallSettings) => {
    if (next.from >= next.to) return notify('שעות לא תקינות', 'שעת הסיום צריכה להיות אחרי שעת ההתחלה.');
    patch({ matchCalls: next });
  };
  const docMail = mail ?? { documentsEmail: acc.settings.documentsEmail ?? '', accountantEmail: acc.settings.accountantEmail ?? '' };
  const editMail = (k: keyof DocMail, v: string) => {
    setMail({ ...docMail, [k]: v });
    if (mailErr[k]) setMailErr({ ...mailErr, [k]: undefined });
  };
  const saveMail = () => {
    const parsed = docMailSchema.safeParse({ documentsEmail: docMail.documentsEmail.trim(), accountantEmail: docMail.accountantEmail.trim() });
    if (!parsed.success) {
      const errs: Partial<DocMail> = {};
      for (const i of parsed.error.issues) errs[i.path[0] as keyof DocMail] = 'כתובת מייל לא תקינה';
      return setMailErr(errs);
    }
    m.mutate(
      { path: '/api/vendors/me/settings', method: 'PATCH', json: parsed.data },
      {
        onSuccess: (a) => {
          setMail(null);
          notify('כתובות המייל נשמרו', a.settings.accountantEmail ? 'מעכשיו כל קבלה והוצאה יישלחו גם לרואה החשבון.' : undefined, 'success');
        },
        onError: (e) => notify('השמירה נכשלה', errorMessage(e), 'error'),
      },
    );
  };

  async function changePassword() {
    if (pw.next.length < 6) return notify('הסיסמה קצרה מדי', 'לפחות 6 תווים.');
    setPwBusy(true);
    const { error } = await authClient.changePassword({ currentPassword: pw.current, newPassword: pw.next });
    setPwBusy(false);
    if (error) return notify('לא הצלחנו לשנות סיסמה', error.message ?? 'בדקו את הסיסמה הנוכחית.');
    setPw({ current: '', next: '' });
    notify('הסיסמה עודכנה');
  }

  return (
    <Screen back backTo="/vendor/business" title="הגדרות">
      <Section title="התראות">
        {NOTIFICATION_KINDS.map((n) => (
          <Toggle
            key={n.key}
            label={n.label}
            value={acc.settings.notifications[n.key as NotificationKind]}
            onChange={(v) => patch({ notifications: { [n.key]: v } })}
          />
        ))}
      </Section>

      <Section title="לקוחות">
        <Toggle
          label="הוספה אוטומטית של כל פנייה חדשה ללקוחות"
          hint="כשכבוי, אפשר להוסיף לקוח בלחיצה מתוך השיחה."
          value={acc.settings.autoLeadFromInquiry}
          onChange={(v) => patch({ autoLeadFromInquiry: v })}
        />
        <Toggle
          label="תזכורת להוציא קבלה אחרי אירוע"
          hint="ביום האירוע ואחריו, כשעוד אין קבלה ללקוח."
          value={acc.settings.receiptNudges !== false}
          onChange={(v) => patch({ receiptNudges: v })}
        />
      </Section>

      <Section title="שיחות התאמה">
        <Toggle
          label="זוגות יכולים לקבוע איתי שיחת התאמה"
          hint="הזוג בוחר שעה פנויה מתוך השעות שלכם, והשיחה נכנסת ליומן."
          value={calls.enabled}
          onChange={(v) => saveCalls({ ...calls, enabled: v })}
        />
        {calls.enabled ? (
          <View style={{ gap: space.md, paddingTop: space.sm }}>
            <View style={{ gap: space.xs }}>
              <Text variant="caption" color={colors.inkSoft}>
                ימים
              </Text>
              <ChipGroup>
                {DAY_NAMES.map((d, i) => (
                  <Chip
                    key={d}
                    label={d}
                    selected={calls.days.includes(i)}
                    onPress={() => saveCalls({ ...calls, days: calls.days.includes(i) ? calls.days.filter((x) => x !== i) : [...calls.days, i] })}
                  />
                ))}
              </ChipGroup>
            </View>
            <View style={{ flexDirection: 'row', gap: space.md }}>
              <View style={{ flex: 1 }}>
                <TimeSelect label="משעה" value={calls.from} onChange={(from) => saveCalls({ ...calls, from })} />
              </View>
              <View style={{ flex: 1 }}>
                <TimeSelect label="עד שעה" value={calls.to} onChange={(to) => saveCalls({ ...calls, to })} />
              </View>
            </View>
            <View style={{ gap: space.xs }}>
              <Text variant="caption" color={colors.inkSoft}>
                אורך שיחה
              </Text>
              <ChipGroup>
                {([15, 20, 30] as const).map((n) => (
                  <Chip key={n} label={`${n} דקות`} selected={calls.slotMinutes === n} onPress={() => saveCalls({ ...calls, slotMinutes: n })} />
                ))}
              </ChipGroup>
            </View>
          </View>
        ) : null}
      </Section>

      <Section title="פרטים למסמכים">
        <TextField label="עוסק מורשה / ח.פ" ltr keyboardType="number-pad" value={inv.taxId} onChangeText={(taxId) => setInvoice({ ...inv, taxId })} />
        <TextField label="כתובת העסק" value={inv.address} onChangeText={(address) => setInvoice({ ...inv, address })} />
        {invoice ? (
          <Button
            label="שמירת הפרטים"
            loading={m.isPending}
            onPress={() =>
              m.mutate(
                { path: '/api/vendors/me/settings', method: 'PATCH', json: { taxId: inv.taxId.trim() || null, businessAddress: inv.address.trim() || null } },
                { onSuccess: () => setInvoice(null), onError: (e) => notify('השמירה נכשלה', errorMessage(e)) },
              )
            }
          />
        ) : null}
      </Section>

      <Section title="מסמכים ורואה חשבון">
        <Text variant="caption" color={colors.inkMuted}>
          כל קבלה שתפיקו וכל צילום קבלה של הוצאה נשלחים במייל עם הקובץ, מהמייל של SOON ובשם העסק שלכם. תשובה למייל תגיע אליכם.
        </Text>
        <TextField
          label="המייל שלי (לעותקים)"
          ltr
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder={acc.accountEmail ?? 'name@example.com'}
          value={docMail.documentsEmail}
          onChangeText={(v) => editMail('documentsEmail', v)}
          error={mailErr.documentsEmail}
        />
        <TextField
          label="המייל של רואה החשבון"
          ltr
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder="accountant@example.com"
          value={docMail.accountantEmail}
          onChangeText={(v) => editMail('accountantEmail', v)}
          error={mailErr.accountantEmail}
        />
        {mail ? <Button label="שמירת כתובות המייל" loading={m.isPending} onPress={saveMail} /> : null}
        <Toggle
          label="שליחה אוטומטית לרואה החשבון"
          hint="כשכבוי, העותקים מגיעים רק אליכם, ואפשר לשלוח לרואה החשבון מכל מסמך."
          value={acc.settings.autoSendToAccountant}
          onChange={(v) => patch({ autoSendToAccountant: v })}
        />
        {!acc.mailAvailable ? (
          <Text variant="caption" color={colors.accent}>
            השליחה במייל עוד לא פעילה. הכתובות נשמרות, והשליחה תתחיל כשהיא תופעל.
          </Text>
        ) : null}
      </Section>

      <Section title="חשבון">
        <Row label="אימייל" value={user?.email ?? ''} />
        <GoogleLinkRow path="/vendor/settings" />
        {/* Accounts that sign in only with Google have no password to change. */}
        {accounts.data?.includes('credential') ? (
          <>
            <TextField label="סיסמה נוכחית" ltr secureTextEntry value={pw.current} onChangeText={(current) => setPw({ ...pw, current })} />
            <TextField label="סיסמה חדשה" ltr secureTextEntry value={pw.next} onChangeText={(next) => setPw({ ...pw, next })} />
            <Button label="שינוי סיסמה" variant="outline" loading={pwBusy} disabled={!pw.current || !pw.next} onPress={changePassword} />
          </>
        ) : null}
      </Section>

      <Section title="מדריכים">
        <Button
          variant="outline"
          icon="compass"
          label="הצגת המדריכים מחדש"
          onPress={async () => {
            if (user) await resetGuides(user.id);
            notify('המדריכים יוצגו שוב', 'בכל מסך שתפתחו.');
          }}
        />
      </Section>

      <Section title="שפה והעדפות">
        <View style={styles.toggle}>
          <Text variant="body" style={{ flex: 1 }}>
            שפת האפליקציה
          </Text>
          <LangSwitch />
        </View>
      </Section>

      <Button label="התנתקות" variant="ghost" icon="log-out" onPress={signOutToStart} />
      <DeleteAccountButton vendor />
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.md }}>
      <Text variant="eyebrow" color={colors.inkMuted} style={styles.sectionTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body">{label}</Text>
        {hint ? (
          <Text variant="caption" color={colors.inkMuted}>
            {hint}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: value }}
        accessibilityLabel={label}
        hitSlop={8}
        onPress={() => onChange(!value)}
        style={[styles.track, value && styles.trackOn, { alignItems: value ? 'flex-end' : 'flex-start' }]}>
        <View style={[styles.thumb, value && styles.thumbOn]} />
      </Pressable>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.toggle}>
      <Text variant="body" style={{ flex: 1 }}>
        {label}
      </Text>
      <Text variant="bodySmall" color={colors.inkSoft} style={{ fontFamily: fonts.body }}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 6 },
  track: { borderRadius: 13, width: 46, height: 26, padding: 3, borderWidth: 1, borderColor: colors.stoneDeep, backgroundColor: colors.surface, justifyContent: 'center' },
  trackOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  thumb: { borderRadius: 9, width: 18, height: 18, backgroundColor: colors.stoneDeep },
  thumbOn: { backgroundColor: colors.inverse },
});
