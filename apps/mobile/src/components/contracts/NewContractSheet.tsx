import Feather from '@expo/vector-icons/Feather';
import { router, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { LEAD_STATUS_LABELS, type ContractDTO, type ContractTemplateDTO, type LeadsDTO } from '@soon/shared';

import { errorMessage } from '@/lib/api';
import { formatDay } from '@/lib/dates';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';

export type TemplatesResponse = { items: ContractTemplateDTO[]; starters: { name: string; body: string }[]; aiAvailable: boolean };

type Source = { kind: 'template'; id: string } | { kind: 'starter'; index: number } | { kind: 'blank' };

/**
 * New contract: pick the client (from the client list, a name for someone outside it, or no
 * client yet) and a template. The server fills names, date, package, price and payments from the
 * client card; anything missing is filled in the contract itself.
 */
export function NewContractSheet({
  visible,
  onClose,
  leadId: fixedLead,
  templateId,
}: {
  visible: boolean;
  onClose: () => void;
  leadId?: string;
  templateId?: string;
}) {
  const templates = useApiQuery<TemplatesResponse>(keys.contractTemplates, visible ? '/api/vendors/me/contract-templates' : null);
  const leads = useApiQuery<LeadsDTO>(keys.leads, visible && !fixedLead ? '/api/leads' : null);
  const create = useApiMutation<ContractDTO>({ invalidate: [keys.contracts] });
  const [leadId, setLeadId] = useState<string | null>(fixedLead ?? null);
  const [outside, setOutside] = useState(false);
  const [clientName, setClientName] = useState('');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<Source | null>(templateId ? { kind: 'template', id: templateId } : null);
  const [error, setError] = useState<string>();

  const leadList = useMemo(() => {
    const q = query.trim();
    const all = leads.data?.items ?? [];
    const sorted = [...all].sort((a, b) => Number(b.status === 'booked') - Number(a.status === 'booked'));
    return (q ? sorted.filter((l) => l.clientName.includes(q)) : sorted).slice(0, 8);
  }, [leads.data, query]);

  const mine = templates.data?.items ?? [];
  const starters = templates.data?.starters ?? [];
  const chosenSource: Source = source ?? (mine[0] ? { kind: 'template', id: mine[0].id } : { kind: 'starter', index: 0 });
  // No clients yet (or the list failed): go straight to a typed name, which may stay empty.
  const noLeads = !fixedLead && (leads.isError || (leads.data != null && leads.data.items.length === 0));
  const manual = outside || noLeads;
  const clientOk = Boolean(leadId) || manual;

  async function submit() {
    setError(undefined);
    try {
      const c = await create.mutateAsync({
        path: '/api/vendors/me/contracts',
        json: {
          leadId: leadId ?? undefined,
          clientName: manual && clientName.trim() ? clientName.trim() : undefined,
          templateId: chosenSource.kind === 'template' ? chosenSource.id : undefined,
          starter: chosenSource.kind === 'starter' ? chosenSource.index : undefined,
        },
      });
      onClose();
      router.push(`/vendor/contracts/${c.id}` as Href);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const pick = (s: Source) => () => setSource(s);
  const same = (s: Source) => JSON.stringify(s) === JSON.stringify(chosenSource);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      eyebrow="חוזה חדש"
      title="למי ועל בסיס מה?"
      footer={<Button label="יצירת החוזה" icon="file-plus" loading={create.isPending} disabled={!clientOk} onPress={() => void submit()} testID="create-contract" />}>
      {!fixedLead ? (
        <View style={{ gap: space.sm }}>
          <Text variant="label">הלקוח</Text>
          {!manual ? (
            <>
              <TextField label="חיפוש לקוח" value={query} onChangeText={setQuery} placeholder="שם הלקוח" />
              {leadList.map((l) => (
                <Option
                  key={l.id}
                  on={leadId === l.id}
                  title={l.clientName}
                  hint={[LEAD_STATUS_LABELS[l.status], l.eventDate ? formatDay(l.eventDate) : null].filter(Boolean).join(' · ')}
                  onPress={() => setLeadId(l.id)}
                />
              ))}
              {leads.data && !leadList.length ? (
                <Text variant="caption" color={colors.inkMuted}>
                  לא נמצאו לקוחות
                </Text>
              ) : null}
            </>
          ) : (
            <View style={{ gap: 4 }}>
              <TextField label="שם הלקוח (לא חובה)" value={clientName} onChangeText={setClientName} placeholder="למשל: נועה ואיתי כהן" testID="new-contract-client" />
              <Text variant="caption" color={colors.inkSoft}>
                אפשר להשאיר ריק ולמלא את הפרטים בחוזה.
              </Text>
            </View>
          )}
          {noLeads ? null : (
            <Pressable
              onPress={() => {
                setOutside(!outside);
                setLeadId(null);
              }}
              accessibilityRole="button"
              testID="toggle-manual-client">
              <Text variant="bodySmall" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
                {outside ? 'בחירה מרשימת הלקוחות' : 'לקוח שלא ברשימה, או ללא לקוח כרגע'}
              </Text>
            </Pressable>
          )}
        </View>
      ) : null}

      <View style={{ gap: space.sm, marginTop: space.md }}>
        <Text variant="label">התבנית</Text>
        {mine.map((t) => (
          <Option key={t.id} on={same({ kind: 'template', id: t.id })} title={t.name} hint="התבנית שלי" onPress={pick({ kind: 'template', id: t.id })} />
        ))}
        {starters.map((t, i) => (
          <Option key={t.name} on={same({ kind: 'starter', index: i })} title={t.name} hint="תבנית מוכנה של SOON" onPress={pick({ kind: 'starter', index: i })} />
        ))}
        <Option on={same({ kind: 'blank' })} title="מסמך ריק" hint="כותבים מאפס או עם ה-AI" onPress={pick({ kind: 'blank' })} />
      </View>
      {error ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error}
        </Text>
      ) : null}
    </Sheet>
  );
}

function Option({ on, title, hint, onPress }: { on: boolean; title: string; hint?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.opt, on && styles.optOn]}>
      <Feather name={on ? 'check-circle' : 'circle'} size={18} color={on ? colors.accent : colors.inkMuted} />
      <View style={{ flex: 1 }}>
        <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
          {title}
        </Text>
        {hint ? (
          <Text variant="caption" color={colors.inkSoft}>
            {hint}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  opt: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm + 4, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  optOn: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
});
