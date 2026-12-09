import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { CoupleContractItem } from '@soon/shared';

import { ContractStatusPill } from '@/components/contracts/StatusPill';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { EmptyState } from '@/components/ui';
import { formatDate } from '@/lib/dates';
import { keys, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

/** The couple's contracts from vendors: waiting for signature first, then signed. */
export default function CoupleContracts() {
  const q = useApiQuery<{ items: CoupleContractItem[] }>(keys.coupleContracts, '/api/weddings/me/contracts');
  const items = [...(q.data?.items ?? [])].sort((a, b) => Number(b.status === 'sent') - Number(a.status === 'sent'));

  return (
    <Screen back backTo="/couple/planning" title="חוזים מספקים" refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? null : items.length === 0 ? (
        <EmptyState icon="edit-3" title="עוד אין חוזים" body="כשספק ישלח לכם חוזה, הוא יופיע כאן ובצ׳אט איתו. חותמים ישר מהטלפון." />
      ) : (
        items.map((c) => (
          <Pressable
            key={c.token}
            onPress={() => router.push(`/sign/${c.token}` as Href)}
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
            accessibilityRole="button">
            {c.vendorLogoUrl ? <Image source={c.vendorLogoUrl} style={styles.logo} contentFit="cover" /> : <Feather name="file-text" size={22} color={colors.gold} />}
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
                {c.vendorName}
              </Text>
              <Text variant="caption" color={colors.inkSoft}>
                {c.title}
              </Text>
              <Text variant="caption" color={colors.inkMuted}>
                {c.signedAt ? `נחתם ${formatDate(c.signedAt)}` : c.sentAt ? `נשלח ${formatDate(c.sentAt)}` : ''}
              </Text>
            </View>
            <ContractStatusPill status={c.status} />
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface, ...shadow.sm },
  logo: { width: 40, height: 40, borderRadius: 20 },
});
