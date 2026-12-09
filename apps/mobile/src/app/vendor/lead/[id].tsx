import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { LEAD_STATUS_LABELS, type LeadDetailDTO, type LeadStatus } from '@soon/shared';

import { Button } from '@/components/Button';
import { LeadContracts } from '@/components/contracts/LeadContracts';
import { LeadPaymentsSection } from '@/components/crm/LeadPayments';
import { LeadActions, LeadCalendar, LeadDetails, LeadMeta, LeadNextStep, LeadNotes, LeadStage } from '@/components/crm/LeadSections';
import { FirstMessageSheet, LeadEditSheet, NoteSheet } from '@/components/crm/LeadSheets';
import { useLeadUpdate } from '@/components/crm/useLeadUpdate';
import { Loading, Screen } from '@/components/Screen';
import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { keys, useApiQuery } from '@/lib/query';
import { space } from '@/theme/tokens';

/**
 * One client (spec §10). Top to bottom: contact, what to do next, stage, event facts, calendar,
 * payments, notes. Each block is its own component (components/crm) so blocks can be added or
 * replaced without touching the others.
 */
export default function LeadDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useApiQuery<LeadDetailDTO>(keys.lead(id), `/api/leads/${id}`);
  const update = useLeadUpdate(id);
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<'add' | 'edit' | null>(null);
  const [writing, setWriting] = useState(false);

  if (q.isPending || !q.data) return <Loading />;
  const l = q.data;

  const setStatus = (status: LeadStatus) =>
    update.mutate(
      { path: `/api/leads/${id}`, method: 'PATCH', json: { status } },
      {
        onSuccess: async (res) => {
          // Just closed and no booked slot yet: offer to block the date (nothing is created without the vendor).
          if (res.suggestCalendar && (await confirm('הלקוח נסגר', 'לסמן את התאריך כתפוס ביומן?', 'ליומן'))) {
            router.push('/vendor/calendar' as Href);
          }
        },
        onError: (e) => notify('השלב לא עודכן', errorMessage(e), 'error'),
      },
    );

  async function remove() {
    if (!(await confirm('מחיקת לקוח', `למחוק את ${l.clientName} מרשימת הלקוחות?`, 'מחיקה'))) return;
    try {
      await api(`/api/leads/${id}`, { method: 'DELETE' });
      await Promise.all([qc.invalidateQueries({ queryKey: keys.leads }), qc.invalidateQueries({ queryKey: keys.dashboard })]);
      router.replace('/vendor/leads' as Href);
    } catch (e) {
      notify('הלקוח לא נמחק', errorMessage(e), 'error');
    }
  }

  const subtitle = [LEAD_STATUS_LABELS[l.status], l.couple?.handle ? `@${l.couple.handle}` : l.source === 'manual' ? 'לקוח חיצוני' : null]
    .filter(Boolean)
    .join('  ·  ');

  return (
    <Screen back backTo="/vendor/leads" title={l.clientName} subtitle={subtitle} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <LeadActions lead={l} onFirstMessage={() => setWriting(true)} onNote={() => setNote('add')} />
      <LeadNextStep lead={l} />
      <LeadStage lead={l} onChange={setStatus} busy={update.isPending} />
      <LeadDetails lead={l} onEdit={() => setEditing(true)} />
      <LeadCalendar lead={l} />
      <LeadPaymentsSection lead={l} />
      <LeadContracts lead={l} />
      <LeadNotes lead={l} onAdd={() => setNote('add')} onEdit={() => setNote('edit')} />

      <View style={{ gap: space.sm }}>
        <LeadMeta lead={l} />
        {l.source === 'manual' ? <Button label="מחיקת הלקוח" variant="ghost" size="sm" icon="trash-2" onPress={() => void remove()} /> : null}
      </View>

      {editing ? <LeadEditSheet lead={l} visible onClose={() => setEditing(false)} /> : null}
      {note ? <NoteSheet lead={l} mode={note} onClose={() => setNote(null)} /> : null}
      {l.weddingId && !l.conversationId ? <FirstMessageSheet weddingId={l.weddingId} visible={writing} onClose={() => setWriting(false)} /> : null}
    </Screen>
  );
}
