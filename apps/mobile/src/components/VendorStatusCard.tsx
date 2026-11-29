import { router } from 'expo-router';
import { View } from 'react-native';

import { getVendorReadiness, isVendorReady, type VendorOwnerDTO } from '@soon/shared';

import { borderAtStart, colors, padAtStart, space } from '@/theme/tokens';

import { Button } from './Button';
import { Text } from './Text';
import { Card, ReadinessList, StatusBadge } from './ui';

/**
 * Whether couples can see the storefront. Vendors go live at once (no approval); only an admin
 * can disable one. An incomplete profile gets the list of what is still missing.
 */
export function VendorStatusCard({ vendor }: { vendor: VendorOwnerDTO }) {
  const disabled = vendor.status === 'suspended';
  const ready = isVendorReady(vendor);

  return (
    <Card tone={disabled ? 'muted' : 'plain'}>
      <StatusBadge status={vendor.status} />
      <View style={{ gap: space.xs }}>
        <Text variant="h2">{disabled ? 'הפרופיל הושבת' : 'הפרופיל שלכם פעיל'}</Text>
        <Text variant="bodySmall" color={colors.inkSoft}>
          {disabled
            ? 'הפרופיל אינו מוצג לזוגות כרגע. לפרטים צרו קשר עם צוות SOON.'
            : ready
              ? 'זוגות יכולים למצוא אתכם ולצפות בעמוד העסק.'
              : 'זוגות כבר יכולים למצוא אתכם. השלימו את הפרופיל כדי לבלוט בחיפוש.'}
        </Text>
      </View>
      {disabled && vendor.statusReason ? (
        <View style={{ ...borderAtStart(2, colors.danger), ...padAtStart(space.md), gap: 2 }}>
          <Text variant="caption" color={colors.inkMuted}>
            הערת הצוות
          </Text>
          <Text variant="bodySmall">{vendor.statusReason}</Text>
        </View>
      ) : null}
      {!disabled && !ready ? (
        <>
          <ReadinessList items={getVendorReadiness(vendor)} />
          <Button variant="outline" label="השלמת הפרופיל" onPress={() => router.push('/vendor/business')} />
        </>
      ) : null}
      {!disabled ? (
        <Button
          variant="outline"
          label="צפייה בעמוד העסק"
          onPress={() => router.push({ pathname: '/v/[slug]', params: { slug: vendor.slug } })}
        />
      ) : null}
    </Card>
  );
}
