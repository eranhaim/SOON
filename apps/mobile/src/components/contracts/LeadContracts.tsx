import Feather from '@expo/vector-icons/Feather';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ContractListItem, LeadDetailDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { LeadSection } from '@/components/crm/LeadSection';
import { PressableScale } from '@/components/motion';
import { Text } from '@/components/Text';
import { keys, useApiQuery } from '@/lib/query';
import { colors, fonts, hairline, space } from '@/theme/tokens';

import { NewContractSheet } from './NewContractSheet';
import { ContractStatusPill } from './StatusPill';

/** Contracts of one client, on the vendor's client screen. */
export function LeadContracts({ lead }: { lead: LeadDetailDTO }) {
  const [creating, setCreating] = useState(false);
  const q = useApiQuery<{ items: ContractListItem[] }>([...keys.contracts, 'lead', lead.id], `/api/vendors/me/contracts?leadId=${lead.id}`);
  const items = q.data?.items ?? [];

  return (
    <LeadSection title="חוזים" action={items.length ? { label: 'חוזה חדש', onPress: () => setCreating(true) } : undefined}>
      {items.length === 0 ? (
        <View style={{ gap: space.sm }}>
          <Text variant="bodySmall" color={colors.inkSoft}>
            {lead.status === 'booked' ? 'הלקוח סגר — זה הזמן לשלוח חוזה לחתימה.' : 'עוד אין חוזה ללקוח הזה.'}
          </Text>
          <Button
            label="יצירת חוזה"
            variant={lead.status === 'booked' ? 'primary' : 'outline'}
            testID="lead-new-contract"
            onPress={() => setCreating(true)}
          />
        </View>
      ) : (
        items.map((c) => (
          <PressableScale
            key={c.id}
            accessibilityRole="button"
            onPress={() => router.push(`/vendor/contracts/${c.id}` as Href)}
            style={styles.row}>
            <Feather name="file-text" size={18} color={colors.accent} />
            <Text variant="body" style={{ flex: 1, fontFamily: fonts.bodyMedium }} numberOfLines={1}>
              {c.title}
            </Text>
            <ContractStatusPill status={c.status} />
          </PressableScale>
        ))
      )}
      {creating ? <NewContractSheet visible leadId={lead.id} onClose={() => setCreating(false)} /> : null}
    </LeadSection>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: hairline,
    borderBottomColor: colors.line,
  },
});
