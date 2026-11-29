import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { faqTemplatesFor, vendorFaqInputSchema, type FaqTemplate, type VendorFaqDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { Reveal } from '@/components/motion';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { Card, Chip, ChipGroup, IconButton, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { useOwnVendor } from '@/lib/vendor-context';
import { colors, fonts, space } from '@/theme/tokens';

/** `templateKey` set = a ready question in the vendor's own words. */
type Draft = { id?: string; templateKey?: string; question: string; answer: string };

/**
 * FAQ (spec §5). Ready questions are answered with one tap (multiple choice);
 * vendors can reword or delete them, and add their own questions with free text.
 */
export default function Faq() {
  const { vendor, mutate } = useOwnVendor();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  const templates = faqTemplatesFor(vendor.categorySlug).filter((t) => !vendor.hiddenFaqTemplates.includes(t.key));
  const templateKeys = new Set(templates.map((t) => t.key));
  const byKey = new Map(vendor.faqs.filter((f) => f.templateKey).map((f) => [f.templateKey!, f]));
  const answeredCount = templates.filter((t) => byKey.has(t.key)).length;
  // Free-text questions, and answers to ready questions that no longer fit the category.
  const custom = vendor.faqs.filter((f) => !f.templateKey || !templateKeys.has(f.templateKey));

  async function pick(key: string, option: string) {
    setSaving(key);
    try {
      if (byKey.get(key)?.answer === option) await mutate(`/api/vendors/me/faqs/template/${key}`, { method: 'DELETE' });
      else await mutate(`/api/vendors/me/faqs/template/${key}`, { method: 'PUT', json: { answer: option } });
    } catch (err) {
      notify('השמירה נכשלה', errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  function edit(next: Draft) {
    setError(undefined);
    setDraft(next);
  }

  async function save() {
    if (!draft) return;
    const parsed = vendorFaqInputSchema.safeParse(draft);
    if (!parsed.success) return setError('נא למלא שאלה ותשובה');
    setBusy(true);
    try {
      if (draft.templateKey) {
        await mutate(`/api/vendors/me/faqs/template/${draft.templateKey}/text`, { method: 'PUT', json: parsed.data });
      } else {
        await mutate(draft.id ? `/api/vendors/me/faqs/${draft.id}` : '/api/vendors/me/faqs', {
          method: draft.id ? 'PUT' : 'POST',
          json: parsed.data,
        });
      }
      setDraft(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(f: VendorFaqDTO) {
    if (!(await confirm('מחיקת שאלה', 'למחוק את השאלה?', 'מחיקה'))) return;
    try {
      await mutate(`/api/vendors/me/faqs/${f.id}`, { method: 'DELETE' });
    } catch (err) {
      notify('המחיקה נכשלה', errorMessage(err));
    }
  }

  async function removeTemplate(t: FaqTemplate) {
    if (!(await confirm('מחיקת שאלה', 'למחוק את השאלה? היא לא תוצג בעמוד העסק.', 'מחיקה'))) return;
    setSaving(t.key);
    try {
      await mutate(`/api/vendors/me/faqs/template/${t.key}/hide`, { method: 'POST', json: {} });
      if (draft?.templateKey === t.key) setDraft(null);
    } catch (err) {
      notify('המחיקה נכשלה', errorMessage(err));
    } finally {
      setSaving(null);
    }
  }

  async function restoreTemplates() {
    try {
      await mutate('/api/vendors/me/faqs/hidden/restore', { method: 'POST', json: {} });
    } catch (err) {
      notify('השמירה נכשלה', errorMessage(err));
    }
  }

  const editor = draft ? (
    <Card tone="muted">
      <TextField
        label="שאלה"
        value={draft.question}
        onChangeText={(question) => setDraft({ ...draft, question })}
        autoFocus={!draft.question}
        maxLength={300}
      />
      <TextField
        label="תשובה"
        multiline
        numberOfLines={5}
        maxLength={2000}
        style={styles.answerInput}
        value={draft.answer}
        onChangeText={(answer) => setDraft({ ...draft, answer })}
        autoFocus={!!draft.question && !draft.answer}
      />
      {error ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <Button variant="ghost" label="ביטול" onPress={() => setDraft(null)} style={{ flex: 1 }} />
        <Button label="שמירה" loading={busy} onPress={save} style={{ flex: 2 }} />
      </View>
    </Card>
  ) : null;

  return (
    <Screen title="שאלות נפוצות" back backTo="/vendor/business">
      <Text variant="bodySmall" color={colors.inkSoft}>
        {`בחרו תשובה אחת לכל שאלה, או ערכו אותה בניסוח שלכם. הזוגות רואים את התשובות בעמוד העסק שלכם. עניתם על ${answeredCount} מתוך ${templates.length}.`}
      </Text>

      {templates.map((t, i) => {
        if (draft?.templateKey === t.key) return <View key={t.key}>{editor}</View>;
        const row = byKey.get(t.key);
        // Reworded question or a free-text answer: show it as text, not as choices.
        const ownWords = row && (row.question !== t.question || !t.options.includes(row.answer));
        return (
          <Reveal key={t.key} index={Math.min(i, 8)}>
            <Card style={{ gap: space.sm }}>
              <View style={styles.qRow}>
                <Text variant="body" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
                  {row?.question ?? t.question}
                </Text>
                {saving === t.key ? (
                  <Text variant="caption" color={colors.inkMuted}>
                    שומרים…
                  </Text>
                ) : null}
                <IconButton
                  icon="edit-2"
                  label="עריכה"
                  onPress={() => edit({ templateKey: t.key, question: row?.question ?? t.question, answer: row?.answer ?? '' })}
                />
                <IconButton icon="trash-2" label="מחיקה" onPress={() => removeTemplate(t)} />
              </View>
              {ownWords ? (
                <Text variant="bodySmall" color={colors.inkSoft}>
                  {row.answer}
                </Text>
              ) : (
                <ChipGroup>
                  {t.options.map((o) => (
                    <Chip key={o} label={o} selected={row?.answer === o} onPress={() => pick(t.key, o)} />
                  ))}
                </ChipGroup>
              )}
            </Card>
          </Reveal>
        );
      })}

      {vendor.hiddenFaqTemplates.length > 0 ? (
        <Button variant="ghost" size="sm" label={`החזרת שאלות מוכנות שנמחקו (${vendor.hiddenFaqTemplates.length})`} onPress={restoreTemplates} />
      ) : null}

      <SectionTitle>שאלות משלכם</SectionTitle>
      {draft && !draft.templateKey ? (
        editor
      ) : (
        <Button variant="outline" label="+ הוספת שאלה משלכם" onPress={() => edit({ question: '', answer: '' })} />
      )}

      {custom.map((f) => (
        <Card key={f.id}>
          <View style={styles.qRow}>
            <Text variant="body" style={{ flex: 1, fontFamily: fonts.bodyMedium }}>
              {f.question}
            </Text>
            <IconButton icon="edit-2" label="עריכה" onPress={() => edit({ id: f.id, question: f.question, answer: f.answer })} />
            <IconButton icon="trash-2" label="מחיקה" onPress={() => remove(f)} />
          </View>
          <Text variant="bodySmall" color={colors.inkSoft}>
            {f.answer}
          </Text>
        </Card>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  qRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  answerInput: { minHeight: 140, textAlignVertical: 'top', lineHeight: 22 },
});
