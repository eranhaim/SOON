import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { getVendorReadiness, type AdminVendorDetail, type VendorOwnerDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { VendorPage } from '@/components/VendorPage';
import { Card, Divider, ReadinessList, SectionTitle, StatusBadge } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { confirm } from '@/lib/confirm';
import { formatDate, formatDateTime } from '@/lib/dates';
import { colors, radius, shadow, space } from '@/theme/tokens';

const ACTION_LABELS: Record<string, string> = {
  'vendor.approve': 'אושר',
  'vendor.reject': 'נדחה',
  'vendor.suspend': 'הושבת',
  'vendor.reinstate': 'הופעל מחדש',
};

/** One vendor: storefront as couples see it, owner details, and disable / enable / delete. */
export default function AdminVendorReview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [detail, setDetail] = useState<AdminVendorDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setDetail(await api<AdminVendorDetail>(`/api/admin/vendors/${id}`));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [id]);

  useEffect(() => {
    let alive = true;
    api<AdminVendorDetail>(`/api/admin/vendors/${id}`)
      .then((d) => alive && (setDetail(d), setFailed(false)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id]);

  async function act(action: 'suspend' | 'reinstate') {
    setError(undefined);
    const ok =
      action === 'suspend'
        ? await confirm('השבתת ספק', 'הספק לא יוצג לזוגות עד שתפעילו אותו מחדש. להמשיך?', 'השבתה')
        : await confirm('הפעלה מחדש', 'הספק יוצג שוב לזוגות. להמשיך?', 'הפעלה');
    if (!ok) return;
    setBusy(true);
    try {
      await api<VendorOwnerDTO>(`/api/admin/vendors/${id}/${action}`, { method: 'POST', json: {} });
      await load();
    } catch (err) {
      setError(errorMessage(err, 'הפעולה נכשלה'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError(undefined);
    const ok = await confirm(
      'מחיקת ספק',
      'העסק, התוכן, הלידים, השיחות והחשבון של הספק יימחקו לצמיתות. אי אפשר לבטל. להמשיך?',
      'מחיקה',
    );
    if (!ok) return;
    setBusy(true);
    try {
      await api(`/api/admin/vendors/${id}`, { method: 'DELETE' });
      router.replace('/admin');
    } catch (err) {
      setError(errorMessage(err, 'הפעולה נכשלה'));
    } finally {
      setBusy(false);
    }
  }

  if (failed) {
    return (
      <Screen edges={[]} title="לא הצלחנו לטעון" back backTo="/admin">
        <Button label="נסו שוב" onPress={load} />
      </Screen>
    );
  }
  if (!detail) return <Loading />;
  const { vendor, owner, history } = detail;

  return (
    <Screen edges={[]} title={vendor.businessName} subtitle={vendor.categoryLabel} back backTo="/admin" maxWidth={960}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
        {/* Decision panel */}
        <View style={{ flexGrow: 1, flexBasis: 320, gap: space.lg }}>
          <Card tone="muted">
            <StatusBadge status={vendor.status} />
            <Text variant="bodySmall" color={colors.inkSoft}>
              {vendor.status === 'suspended' ? 'הספק מושבת ולא מוצג לזוגות.' : 'הספק מוצג לזוגות.'}
            </Text>
            <View style={{ gap: space.sm }}>
              {vendor.status === 'suspended' ? (
                <Button label="הפעלה מחדש" loading={busy} onPress={() => act('reinstate')} />
              ) : (
                <Button variant="outline" label="השבתה" loading={busy} onPress={() => act('suspend')} />
              )}
              <Button variant="ghost" label="מחיקת הספק" disabled={busy} onPress={remove} />
            </View>
            {error ? (
              <Text variant="bodySmall" color={colors.danger}>
                {error}
              </Text>
            ) : null}
          </Card>

          <Card>
            <SectionTitle>בעל העסק</SectionTitle>
            <Info label="שם" value={owner.name || '—'} />
            <Info label="אימייל" value={owner.email} ltr />
            <Info label="טלפון" value={vendor.phone ?? '—'} ltr />
            <Info label="נרשם" value={formatDate(owner.createdAt)} />
          </Card>

          <Card>
            <SectionTitle>שלמות הפרופיל</SectionTitle>
            <ReadinessList items={getVendorReadiness(vendor)} />
          </Card>

          {history.length ? (
            <Card>
              <SectionTitle>היסטוריה</SectionTitle>
              {history.map((h, i) => (
                <View key={h.id} style={{ gap: 2 }}>
                  {i > 0 ? <Divider /> : null}
                  <Text variant="bodySmall">{`${ACTION_LABELS[h.action] ?? h.action} · ${formatDateTime(h.createdAt)}`}</Text>
                  <Text variant="caption" color={colors.inkMuted}>
                    {h.adminEmail ?? ''}
                  </Text>
                  {h.reason ? (
                    <Text variant="caption" color={colors.inkSoft}>
                      {h.reason}
                    </Text>
                  ) : null}
                </View>
              ))}
            </Card>
          ) : null}
        </View>

        {/* Storefront exactly as couples will see it */}
        <View style={{ flexGrow: 2, flexBasis: 420, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.surface, ...shadow.sm, paddingBottom: space.lg }}>
          <VendorPage vendor={vendor} />
        </View>
      </View>
    </Screen>
  );
}

function Info({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.md }}>
      <Text variant="bodySmall" color={colors.inkMuted} style={{ width: 64 }}>
        {label}
      </Text>
      <Text variant="bodySmall" style={{ flex: 1, writingDirection: ltr ? 'ltr' : 'rtl' }}>
        {value}
      </Text>
    </View>
  );
}
