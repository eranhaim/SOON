import Feather from '@expo/vector-icons/Feather';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CONTRACT_STATUS_LABELS, CONTRACT_STATUSES, type ContractListItem, type ContractStatus, type ContractTemplateDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { NewContractSheet, type TemplatesResponse } from '@/components/contracts/NewContractSheet';
import { ContractStatusPill, LegalNote } from '@/components/contracts/StatusPill';
import { Screen } from '@/components/Screen';
import { Segmented } from '@/components/Segmented';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { Chip, ChipGroup, EmptyState } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { formatDate, formatDay } from '@/lib/dates';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

type Tab = 'contracts' | 'templates';

/** Contracts library (spec §12): client contracts by status, and the vendor's templates. */
export default function Contracts() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'templates' ? 'templates' : 'contracts');
  const [creating, setCreating] = useState(false);

  return (
    <Screen back backTo="/vendor/business" eyebrow="כספים ומסמכים" title="חוזים והסכמים">
      <Segmented
        options={[
          { key: 'contracts', label: 'חוזים ללקוחות' },
          { key: 'templates', label: 'התבניות שלי' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'contracts' ? <ContractList onNew={() => setCreating(true)} /> : <Templates />}
      <LegalNote />
      {creating ? <NewContractSheet visible onClose={() => setCreating(false)} /> : null}
    </Screen>
  );
}

function ContractList({ onNew }: { onNew: () => void }) {
  const [status, setStatus] = useState<ContractStatus | null>(null);
  const [q, setQ] = useState('');
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (q.trim()) params.set('q', q.trim());
  const list = useApiQuery<{ items: ContractListItem[] }>([...keys.contracts, 'list', status, q.trim()], `/api/vendors/me/contracts?${params}`);
  const items = list.data?.items ?? [];

  return (
    <View style={{ gap: space.md }}>
      <Button label="חוזה חדש" icon="file-plus" onPress={onNew} testID="new-contract" />
      <TextField label="חיפוש" value={q} onChangeText={setQ} placeholder="שם לקוח או שם החוזה" />
      <ChipGroup>
        <Chip label="הכל" selected={!status} onPress={() => setStatus(null)} />
        {CONTRACT_STATUSES.map((s) => (
          <Chip key={s} label={CONTRACT_STATUS_LABELS[s]} selected={status === s} onPress={() => setStatus(s)} />
        ))}
      </ChipGroup>
      {list.isPending ? null : items.length === 0 ? (
        <EmptyState
          icon="file-text"
          title={status || q ? 'אין חוזים שמתאימים לחיפוש' : 'עוד אין חוזים'}
          body="יוצרים חוזה מתבנית, והפרטים של הלקוח והאירוע נכנסים לבד. אחר כך שולחים לחתימה באפליקציה או בקישור."
        />
      ) : (
        items.map((c) => (
          <Pressable
            key={c.id}
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
            onPress={() => router.push(`/vendor/contracts/${c.id}` as Href)}
            accessibilityRole="button"
            testID={`contract-row-${c.id}`}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text variant="body" color={c.clientName ? colors.ink : colors.inkMuted} style={{ fontFamily: fonts.bodyMedium }}>
                {c.clientName || 'ללא שם לקוח'}
              </Text>
              <Text variant="caption" color={colors.inkSoft}>
                {[c.title, c.eventDate ? `אירוע ${formatDay(c.eventDate)}` : null].filter(Boolean).join(' · ')}
              </Text>
              <Text variant="caption" color={colors.inkMuted}>
                {c.signedAt ? `נחתם ${formatDate(c.signedAt)}` : c.sentAt ? `נשלח ${formatDate(c.sentAt)}` : `נוצר ${formatDate(c.createdAt)}`}
              </Text>
            </View>
            <ContractStatusPill status={c.status} />
          </Pressable>
        ))
      )}
    </View>
  );
}

function Templates() {
  const q = useApiQuery<TemplatesResponse>(keys.contractTemplates, '/api/vendors/me/contract-templates');
  const add = useApiMutation<ContractTemplateDTO>({ invalidate: [keys.contractTemplates] });
  const items = q.data?.items ?? [];
  const ai = q.data?.aiAvailable ?? false;

  async function adopt(s: { name: string; body: string }) {
    try {
      const t = await add.mutateAsync({ path: '/api/vendors/me/contract-templates', json: s });
      router.push(`/vendor/contracts/template/${t.id}` as Href);
    } catch (e) {
      notify('התבנית לא נוספה', errorMessage(e), 'error');
    }
  }

  return (
    <View style={{ gap: space.md }}>
      <View style={styles.newRow}>
        <NewTile icon="edit" label="מסמך ריק" onPress={() => router.push('/vendor/contracts/template/new' as Href)} />
        <NewTile icon="zap" label="כתיבה עם AI" disabled={!ai} onPress={() => router.push('/vendor/contracts/template/new?mode=ai' as Href)} />
        <NewTile icon="upload" label="העלאת חוזה קיים" disabled={!ai} onPress={() => router.push('/vendor/contracts/template/new?mode=import' as Href)} />
      </View>
      {!ai && q.data ? (
        <Text variant="caption" color={colors.inkMuted}>
          עוזר ה-AI לא זמין כרגע. אפשר לכתוב ולערוך תבניות ידנית.
        </Text>
      ) : null}

      {items.map((t) => (
        <Pressable
          key={t.id}
          style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
          onPress={() => router.push(`/vendor/contracts/template/${t.id}` as Href)}
          accessibilityRole="button">
          <Feather name="file-text" size={20} color={colors.gold} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="body" style={{ fontFamily: fonts.bodyMedium }}>
              {t.name}
            </Text>
            <Text variant="caption" color={colors.inkMuted}>{`עודכנה ${formatDate(t.updatedAt)}`}</Text>
          </View>
          <Feather name="chevron-left" size={18} color={colors.inkMuted} />
        </Pressable>
      ))}

      <Text variant="eyebrow" color={colors.gold} style={{ marginTop: space.sm }}>
        תבניות מוכנות להתחלה
      </Text>
      {(q.data?.starters ?? []).map((s) => (
        <View key={s.name} style={styles.card}>
          <Feather name="book-open" size={20} color={colors.inkSoft} />
          <Text variant="body" style={{ flex: 1 }}>
            {s.name}
          </Text>
          <Button label="הוספה לתבניות שלי" size="sm" variant="soft" loading={add.isPending} onPress={() => void adopt(s)} />
        </View>
      ))}
    </View>
  );
}

function NewTile({ icon, label, onPress, disabled }: { icon: 'edit' | 'zap' | 'upload'; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable disabled={disabled} onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.tile, disabled && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}>
      <Feather name={icon} size={20} color={colors.accent} />
      <Text variant="caption" align="center" style={{ fontFamily: fonts.bodyMedium }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface, ...shadow.sm },
  newRow: { flexDirection: 'row', gap: space.sm },
  tile: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: space.md, paddingHorizontal: space.sm, borderRadius: radius.md, backgroundColor: colors.accentSoft },
});
