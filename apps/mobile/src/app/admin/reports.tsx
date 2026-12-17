import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AdminReportDTO, ReportKind } from '@soon/shared';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { Card, Chip, ChipGroup, EmptyState } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { formatDate, formatTime } from '@/lib/dates';
import { useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

const KIND_LABEL: Record<ReportKind, string> = {
  vendor_chat: 'צ׳אט זוג–ספק',
  couple_chat: 'צ׳אט בין זוגות',
  review: 'ביקורת',
  vendor: 'דף עסק',
  couple: 'זוג בקהילה',
};

/**
 * Reports from users (App Store guideline 1.2): what was reported, a copy of the content at that
 * moment, and the actions: close, hide the review, ban the user who wrote it. Goal: handle within 24 hours.
 */
export default function AdminReports() {
  const qc = useQueryClient();
  const [all, setAll] = useState(false);
  const key = ['admin-reports', all];
  const list = useApiQuery<AdminReportDTO[]>(key, `/api/admin/reports${all ? '?all=1' : ''}`);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<unknown>, done: string) {
    setBusy(id);
    try {
      await fn();
      notify(done);
      await qc.invalidateQueries({ queryKey: ['admin-reports'] });
    } catch (err) {
      notify('הפעולה נכשלה', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function ban(r: AdminReportDTO) {
    if (!r.subject.userId) return;
    const name = r.subject.name ?? 'המשתמש';
    if (!(await confirm('חסימת משתמש', `לחסום את ${name}? הוא/היא יתנתקו מיד, ועמוד העסק (אם יש) יוסתר מזוגות.`, 'חסימה'))) return;
    await run(
      `${r.id}:ban`,
      async () => {
        await api(`/api/admin/users/${r.subject.userId}/ban`, {
          method: 'PUT',
          json: { banned: true, reason: 'הפרה של תנאי השימוש (תוכן פוגעני)' },
        });
        await api(`/api/admin/reports/${r.id}`, { method: 'PUT', json: { resolved: true } });
      },
      'המשתמש נחסם והדיווח נסגר',
    );
  }

  const open = list.data?.filter((r) => !r.resolvedAt).length ?? 0;

  return (
    <Screen
      edges={[]}
      title="דיווחים"
      subtitle={list.data ? (open ? `${open} דיווחים פתוחים · יעד טיפול: 24 שעות` : 'אין דיווחים פתוחים') : undefined}
      maxWidth={960}>
      <ChipGroup>
        <Chip label="פתוחים" selected={!all} onPress={() => setAll(false)} />
        <Chip label="כל הדיווחים" selected={all} onPress={() => setAll(true)} />
      </ChipGroup>

      {list.data && !list.data.length ? (
        <Card tone="muted">
          <EmptyState icon="flag" title="אין דיווחים" body="כשמשתמש מדווח על שיחה, ביקורת או עמוד, הדיווח יופיע כאן ותישלח אליכם הודעה במייל." />
        </Card>
      ) : null}

      {list.data?.map((r) => (
        <Card key={r.id} style={{ gap: space.sm, opacity: r.resolvedAt ? 0.6 : 1 }}>
          <View style={styles.head}>
            <View style={styles.kind}>
              <Text variant="caption" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
                {KIND_LABEL[r.kind]}
              </Text>
            </View>
            <Text variant="body" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
              {r.reason}
            </Text>
            <Text variant="caption" color={colors.inkMuted}>
              {`${formatDate(r.createdAt)} ${formatTime(r.createdAt)}`}
            </Text>
          </View>
          {r.details ? (
            <Text variant="bodySmall" color={colors.inkSoft}>
              {`פירוט: ${r.details}`}
            </Text>
          ) : null}
          {r.snapshot ? (
            <View style={styles.snapshot}>
              <Text variant="caption" color={colors.inkMuted}>
                התוכן בזמן הדיווח
              </Text>
              <Text variant="bodySmall" selectable>
                {r.snapshot}
              </Text>
            </View>
          ) : null}
          <Text variant="caption" color={colors.inkSoft}>
            {`מדווח/ת: ${r.reporter.name ?? 'חשבון שנמחק'}${r.reporter.email ? ` (${r.reporter.email})` : ''}`}
          </Text>
          <Text variant="caption" color={colors.inkSoft}>
            {`כתב/ה את התוכן: ${r.subject.name ?? 'לא ידוע'}${r.subject.email ? ` (${r.subject.email})` : ''}`}
          </Text>
          {r.resolvedAt ? (
            <View style={styles.actions}>
              <Text variant="caption" color={colors.success} style={{ flex: 1 }}>
                {`טופל ${formatDate(r.resolvedAt)}`}
              </Text>
              <Button
                size="sm"
                variant="ghost"
                label="פתיחה מחדש"
                loading={busy === r.id}
                onPress={() => run(r.id, () => api(`/api/admin/reports/${r.id}`, { method: 'PUT', json: { resolved: false } }), 'הדיווח נפתח מחדש')}
              />
            </View>
          ) : (
            <View style={styles.actions}>
              <Button
                size="sm"
                icon="check"
                label="סימון כטופל"
                loading={busy === r.id}
                onPress={() => run(r.id, () => api(`/api/admin/reports/${r.id}`, { method: 'PUT', json: { resolved: true } }), 'הדיווח נסגר')}
              />
              {r.kind === 'review' ? (
                <Button
                  size="sm"
                  variant="outline"
                  icon="eye-off"
                  label="הסתרת הביקורת"
                  loading={busy === `${r.id}:review`}
                  onPress={() =>
                    run(`${r.id}:review`, () => api(`/api/admin/reviews/${r.targetId}`, { method: 'PUT', json: { hidden: true } }), 'הביקורת הוסתרה')
                  }
                />
              ) : null}
              {r.subject.link ? (
                <Button size="sm" variant="outline" icon="briefcase" label="לעמוד העסק" onPress={() => router.push(r.subject.link as Href)} />
              ) : null}
              {r.subject.userId ? (
                <Button size="sm" variant="ghost" icon="slash" label="חסימת המשתמש" loading={busy === `${r.id}:ban`} onPress={() => void ban(r)} />
              ) : null}
            </View>
          )}
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  kind: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: colors.accentSoft },
  snapshot: { gap: 4, padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite, maxHeight: 320, overflow: 'hidden' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
