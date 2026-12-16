import Feather from '@expo/vector-icons/Feather';
import { StyleSheet, View } from 'react-native';

import { ConversationList } from '@/components/ConversationList';
import { PressableScale } from '@/components/motion';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { copyLink, shareLink, webUrl } from '@/lib/links';
import { useOwnVendor } from '@/lib/vendor-context';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

export default function VendorMessages() {
  return (
    <Screen eyebrow="תיבת הודעות" title="הודעות" subtitle="שיחות עם זוגות שפנו אליכם">
      <ChatLinkCard />
      <ConversationList side="vendor" />
    </Screen>
  );
}

/**
 * A link for the Instagram bio: it opens the public page with the message box ready
 * (/v/<slug>?chat=1). A visitor who is not signed in comes back to the chat after sign-up.
 */
function ChatLinkCard() {
  const { vendor } = useOwnVendor();
  const url = webUrl(`/v/${vendor.slug}?chat=1`);
  const live = vendor.status === 'approved';

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Feather name="link" size={16} color={colors.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
            {"הקישור לצ'אט איתכם"}
          </Text>
          <Text variant="caption" color={colors.inkSoft} numberOfLines={1} style={styles.url}>
            {url.replace(/^https?:\/\//, '')}
          </Text>
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="העתקת הקישור" onPress={() => void copyLink(url)} style={styles.btn}>
          <Feather name="copy" size={16} color={colors.accent} />
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="שיתוף הקישור"
          onPress={() => void shareLink(url, vendor.businessName, `דברו איתנו ב־SOON · ${vendor.businessName}`)}
          style={[styles.btn, styles.btnOn]}>
          <Feather name="share-2" size={16} color={colors.inverse} />
        </PressableScale>
      </View>
      <Text variant="caption" color={colors.inkMuted}>
        {live
          ? 'שימו את הקישור בביו באינסטגרם. מי שלוחץ מגיע ישר לחלון ההודעה אליכם, וההודעות מגיעות לכאן.'
          : 'שימו את הקישור בביו באינסטגרם. הוא יפעל אחרי שהעמוד שלכם יאושר.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, ...shadow.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.goldSoft },
  url: { writingDirection: 'ltr', textAlign: 'right' },
  btn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  btnOn: { backgroundColor: colors.accent },
});
