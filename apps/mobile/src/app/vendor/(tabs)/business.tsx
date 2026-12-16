import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PLANS, type VendorAccountDTO } from '@soon/shared';

import { GuideTarget, useGuideTarget } from '@/components/GuideTarget';
import { PressableScale } from '@/components/motion';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { ListRow, StatusBadge } from '@/components/ui';
import { confirm, notify } from '@/lib/confirm';
import { resetDemo, signInDemo, signOutToStart } from '@/lib/demo';
import { copyLink, shareVendorLink, vendorLink } from '@/lib/links';
import { keys, useApiQuery } from '@/lib/query';
import { useSessionUser } from '@/lib/session';
import { useOwnVendor } from '@/lib/vendor-context';
import { galleryCount } from '@/lib/vendor-media';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

const go = (href: string) => () => router.push(href as Href);

/** Business hub: the page as couples see it, the profile form, numbers, money & documents, plan, settings. */
export default function Business() {
  const { vendor } = useOwnVendor();
  const { user } = useSessionUser();
  const account = useApiQuery<VendorAccountDTO>(keys.account, '/api/vendors/me/account').data;
  const [busy, setBusy] = useState<string | null>(null);
  const linkTarget = useGuideTarget('vendor.business.link');
  const isDemo = Boolean(user?.email.endsWith('@demo.soon'));
  const plan = PLANS.find((p) => p.key === account?.plan);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch {
      notify('הפעולה נכשלה', 'נסו שוב בעוד רגע.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen eyebrow="ניהול העסק" title="העסק">
      <GuideTarget id="vendor.business.page">
        <PressableScale onPress={go('/vendor/storefront')} style={styles.cover} accessibilityRole="button" accessibilityLabel="העמוד שלי">
          {vendor.coverUrl ? <Image source={vendor.coverUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={300} /> : null}
          <LinearGradient colors={['rgba(36,18,15,0)', 'rgba(36,18,15,0.8)']} locations={[0.3, 1]} style={StyleSheet.absoluteFill} />
          <View style={styles.coverText}>
            <Text variant="eyebrow" color="rgba(255,255,255,0.75)">
              {vendor.categoryLabel}
            </Text>
            <Text color={colors.inverse} style={styles.name}>
              {vendor.businessName}
            </Text>
            <View style={styles.coverRow}>
              <StatusBadge status={vendor.status} />
              <Text variant="caption" color={colors.inverse} style={{ fontFamily: fonts.bodyMedium }}>
                צפייה ועריכה של עמוד העסק ←
              </Text>
            </View>
          </View>
        </PressableScale>
      </GuideTarget>

      <View ref={linkTarget} collapsable={false} style={styles.linkCard}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
            הקישור שלכם
          </Text>
          <Text variant="caption" color={colors.inkSoft} numberOfLines={1} style={{ writingDirection: 'ltr', textAlign: 'right' }}>
            {vendorLink(vendor.slug).replace(/^https?:\/\//, '')}
          </Text>
          <Text variant="caption" color={colors.inkMuted}>
            {vendor.status === 'approved' ? 'שימו אותו בביו באינסטגרם או שלחו ללקוחות.' : 'הקישור לא פעיל כי העמוד הושבת.'}
          </Text>
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="העתקת הקישור" onPress={() => void copyLink(vendorLink(vendor.slug))} style={styles.linkBtn}>
          <Feather name="copy" size={16} color={colors.accent} />
        </PressableScale>
        <PressableScale accessibilityRole="button" accessibilityLabel="שיתוף הקישור" onPress={() => void shareVendorLink(vendor)} style={[styles.linkBtn, styles.linkBtnOn]}>
          <Feather name="share-2" size={16} color={colors.inverse} />
        </PressableScale>
      </View>

      <Group title="העסק שלי">
        <ListRow icon="eye" label="העמוד שלי" hint="כך זוגות רואים אתכם. הקישו על תמונה כדי לערוך אותה" onPress={go('/vendor/storefront')} />
        <ListRow icon="user" label="עריכת פרופיל" hint="שם, תחום, אודות, אזורים ופרטי קשר" onPress={go('/vendor/profile')} />
        <ListRow icon="image" label="תמונות וסידור" hint={`${galleryCount(vendor.media.length)} · קאבר, לוגו וסדר הגלריה`} onPress={go('/vendor/portfolio')} />
        <ListRow icon="package" label="חבילות ומחירים" hint="מה כל חבילה כוללת ובכמה" onPress={go('/vendor/packages')} />
        <ListRow icon="help-circle" label="שאלות נפוצות" hint="תשובות לשאלות שזוגות שואלים תמיד" onPress={go('/vendor/faq')} />
      </Group>

      <Group title="כספים ומסמכים">
        <ListRow icon="trending-up" label="הכנסות ונתונים" hint="נגבה וצפוי להיכנס, צפיות, פניות ועסקאות" onPress={go('/vendor/finance')} />
        <ListRow icon="folder" label="המסמכים שלי" hint="קבלות, הוצאות עם צילום, חוזים, ורואה החשבון" onPress={go('/vendor/documents')} />
        <ListRow icon="edit-3" label="חוזים והסכמים" hint="תבניות, חוזה לכל לקוח, עריכה עם AI וחתימה דיגיטלית" onPress={go('/vendor/contracts')} />
      </Group>

      <Group title="חשבון">
        <ListRow icon="award" label="מנוי האפליקציה" hint={plan ? `המסלול הנוכחי: ${plan.name}` : 'מסלולים ושדרוג'} onPress={go('/vendor/subscription')} />
        <ListRow icon="settings" label="הגדרות" hint="התראות, חשבון, שפה והעדפות" onPress={go('/vendor/settings')} />
      </Group>

      {isDemo ? (
        <Group title="כלי דמו">
          <ListRow
            icon="heart"
            label={busy === 'couple' ? 'עוברים לצד הזוג…' : 'מעבר לצד הזוג'}
            hint="ראו את האפליקציה כמו שזוג רואה אותה"
            disabled={!!busy}
            onPress={() => run('couple', () => signInDemo('couple'))}
          />
          <ListRow
            icon="rotate-ccw"
            label={busy === 'reset' ? 'מאפסים…' : 'איפוס נתוני הדמו'}
            hint="חזרה למצב ההתחלתי"
            disabled={!!busy}
            onPress={async () => {
              if (await confirm('איפוס נתוני הדמו', 'כל השינויים בחשבונות הדמו יימחקו.', 'איפוס')) {
                await run('reset', async () => {
                  await resetDemo();
                  await signInDemo('vendor');
                });
              }
            }}
          />
          <ListRow icon="chevrons-right" label="חזרה למסך הפתיחה" disabled={!!busy} onPress={() => run('start', signOutToStart)} />
        </Group>
      ) : (
        <Group title="">
          <ListRow icon="log-out" label="התנתקות" onPress={() => run('start', signOutToStart)} />
        </Group>
      )}
    </Screen>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.xs }}>
      {title ? (
        <Text variant="eyebrow" color={colors.inkMuted}>
          {title}
        </Text>
      ) : null}
      <View style={{ borderTopWidth: 1, borderTopColor: colors.ink }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  linkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    ...shadow.sm,
  },
  linkBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  linkBtnOn: { backgroundColor: colors.accent },
  cover: { borderRadius: radius.lg, ...shadow.md, height: 210, overflow: 'hidden', backgroundColor: colors.night },
  coverText: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: space.lg, gap: 4 },
  coverRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  name: { fontFamily: fonts.display, fontSize: 30, lineHeight: 38 },
});
