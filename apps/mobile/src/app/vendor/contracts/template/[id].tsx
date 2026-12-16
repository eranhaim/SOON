import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { renumberDocument, sanitizeDocument, type ContractTemplateDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { AiEditSheet } from '@/components/contracts/AiEditSheet';
import { DocEditor } from '@/components/contracts/DocEditor';
import { NewContractSheet } from '@/components/contracts/NewContractSheet';
import { LegalNote } from '@/components/contracts/StatusPill';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { keys, useApiQuery } from '@/lib/query';
import { colors, radius, space } from '@/theme/tokens';

type Written = { name: string; body: string; notes: string[] };
const MAX_FILE = 8 * 1024 * 1024;

/** A file (web or phone) → base64 without the data: prefix. */
async function toBase64(uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('read failed'));
    r.readAsDataURL(blob);
  });
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

/**
 * A contract template: write by hand, ask the AI to write one, or upload the vendor's existing
 * contract (PDF / photo) and let the AI turn it into a template with fields.
 */
export default function TemplateScreen() {
  const { id, mode: startMode } = useLocalSearchParams<{ id: string; mode?: string }>();
  const isNew = id === 'new';
  const q = useApiQuery<ContractTemplateDTO>(keys.contractTemplate(id), isNew ? null : `/api/vendors/me/contract-templates/${id}`);
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [describe, setDescribe] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [ai, setAi] = useState(false);
  const [using, setUsing] = useState(false);
  const [panel, setPanel] = useState<'ai' | 'import' | null>(startMode === 'ai' ? 'ai' : startMode === 'import' ? 'import' : null);

  const [seen, setSeen] = useState(q.data);
  if (q.data !== seen) {
    setSeen(q.data);
    if (q.data) {
      setName(q.data.name);
      setBody(q.data.body);
    }
  }

  if (!isNew && (q.isPending || !q.data)) return <Loading />;
  const dirty = isNew ? Boolean(name.trim() || body.trim()) : name !== q.data!.name || body !== q.data!.body;

  async function run(key: string, fn: () => Promise<void>, fail = 'הפעולה נכשלה') {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      notify(fail, errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  const apply = (w: Written) => {
    setName((n) => n.trim() || w.name);
    setBody(renumberDocument(sanitizeDocument(w.body)));
    setNotes(w.notes);
    setPanel(null);
  };

  const draft = () =>
    run('draft', async () => apply(await api<Written>('/api/vendors/me/contracts/ai/draft', { method: 'POST', json: { description: describe } })), 'ה-AI לא כתב טיוטה');

  const importFile = () =>
    run(
      'import',
      async () => {
        const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], copyToCacheDirectory: true });
        if (res.canceled || !res.assets[0]) return;
        const a = res.assets[0];
        if (a.size && a.size > MAX_FILE) throw new Error('big');
        const mediaType = a.mimeType ?? (a.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
        const data = await toBase64(a.uri);
        if (data.length > 11_400_000) throw new Error('big');
        apply(await api<Written>('/api/vendors/me/contracts/ai/import', { method: 'POST', json: { mediaType, data } }));
      },
      'הקובץ לא נקרא',
    ).catch(() => undefined);

  /** Saves; true when the template is stored. */
  async function save(quiet = false): Promise<boolean> {
    if (!name.trim()) {
      notify('חסר שם לתבנית', 'תנו לתבנית שם לפני השמירה.', 'error');
      return false;
    }
    let ok = false;
    await run(
      'save',
      async () => {
        const json = { name: name.trim(), body };
        const t = isNew
          ? await api<ContractTemplateDTO>('/api/vendors/me/contract-templates', { method: 'POST', json })
          : await api<ContractTemplateDTO>(`/api/vendors/me/contract-templates/${id}`, { method: 'PUT', json });
        qc.setQueryData(keys.contractTemplate(t.id), t);
        await qc.invalidateQueries({ queryKey: keys.contractTemplates, exact: true });
        if (!quiet) notify('התבנית נשמרה', undefined, 'success');
        if (isNew) router.replace(`/vendor/contracts/template/${t.id}` as Href);
        ok = true;
      },
      'התבנית לא נשמרה',
    );
    return ok;
  }

  /** A contract from this template: unsaved changes are saved first. */
  async function startContract() {
    if (dirty && !(await save(true))) return;
    setUsing(true);
  }

  const duplicate = () =>
    run('dup', async () => {
      const t = await api<ContractTemplateDTO>(`/api/vendors/me/contract-templates/${id}/duplicate`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: keys.contractTemplates, exact: true });
      router.push(`/vendor/contracts/template/${t.id}` as Href);
    });

  async function remove() {
    if (!(await confirm('מחיקת התבנית', 'חוזים שכבר נוצרו ממנה לא יושפעו.', 'מחיקה'))) return;
    await run('del', async () => {
      await api(`/api/vendors/me/contract-templates/${id}`, { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: keys.contractTemplates, exact: true });
      router.replace('/vendor/contracts?tab=templates' as Href);
    });
  }

  return (
    <Screen back backTo="/vendor/contracts?tab=templates" eyebrow="תבנית חוזה" title={isNew ? 'תבנית חדשה' : name || 'תבנית'}>
      {panel === 'ai' ? (
        <View style={styles.panel}>
          <Text variant="h3">כתיבת תבנית עם AI</Text>
          <Text variant="bodySmall" color={colors.inkSoft}>
            ספרו במשפט או שניים מה אתם מספקים ומה חשוב לכם בחוזה. ה-AI יכתוב טיוטה עם שדות שמתמלאים לבד.
          </Text>
          <TextField
            label="תיאור"
            value={describe}
            onChangeText={setDescribe}
            multiline
            style={{ minHeight: 90, textAlignVertical: 'top' }}
            placeholder="למשל: צלם חתונות, חבילה של 10 שעות, מקדמה 30%, ביטול עד 60 יום לפני בלי קנס, אלבום תוך 3 חודשים"
          />
          <Button label="כתיבת טיוטה" icon="zap" loading={busy === 'draft'} disabled={describe.trim().length < 5} onPress={() => void draft()} />
          <Button label="סגירה" variant="ghost" size="sm" onPress={() => setPanel(null)} />
        </View>
      ) : null}
      {panel === 'import' ? (
        <View style={styles.panel}>
          <Text variant="h3">העלאת החוזה שלכם</Text>
          <Text variant="bodySmall" color={colors.inkSoft}>
            העלו PDF או צילום של החוזה שאתם עובדים איתו. ה-AI ישמור על הנוסח שלכם ויהפוך את פרטי הלקוח לשדות שמתמלאים לבד.
          </Text>
          <Button label="בחירת קובץ" icon="upload" loading={busy === 'import'} onPress={() => void importFile()} />
          <Text variant="caption" color={colors.inkMuted}>
            PDF, JPG או PNG עד 8MB. הקריאה לוקחת עד דקה.
          </Text>
          <Button label="סגירה" variant="ghost" size="sm" onPress={() => setPanel(null)} />
        </View>
      ) : null}

      {notes.length ? (
        <View style={[styles.panel, { backgroundColor: colors.goldSoft }]}>
          <Text variant="label">כדאי לבדוק:</Text>
          {notes.map((n, i) => (
            <Text key={i} variant="bodySmall">{`• ${n}`}</Text>
          ))}
        </View>
      ) : null}

      {body.trim() ? (
        <View style={styles.row}>
          <Button label="עריכה עם AI" icon="zap" variant="soft" size="sm" onPress={() => setAi(true)} testID="ai-edit" />
        </View>
      ) : null}
      <TextField label="שם התבנית" value={name} onChangeText={setName} placeholder="למשל: הסכם צילום חתונה" testID="template-name" />
      <View style={{ gap: 2 }}>
        <Text variant="h3">נוסח התבנית</Text>
        <Text variant="caption" color={colors.inkSoft}>
          לוחצים על כותרת או פסקה כדי לערוך אותה. השדות הצבועים מתמלאים לבד בכל חוזה.
        </Text>
      </View>
      <DocEditor body={body} onChange={setBody} testID="template-document" />

      <Button label="שמירת התבנית" icon="save" loading={busy === 'save'} disabled={!dirty} onPress={() => void save()} testID="save-template" />
      {!panel && isNew && !body.trim() ? (
        <View style={styles.row}>
          <Button label="כתיבה עם AI" icon="zap" variant="outline" size="sm" style={{ flex: 1 }} onPress={() => setPanel('ai')} />
          <Button label="העלאת חוזה קיים" icon="upload" variant="outline" size="sm" style={{ flex: 1 }} onPress={() => setPanel('import')} />
        </View>
      ) : null}
      {!isNew ? (
        <View style={styles.row}>
          <Button label="חוזה ללקוח מהתבנית" icon="file-plus" variant="outline" size="sm" style={{ flex: 1 }} loading={busy === 'save'} onPress={() => void startContract()} />
          <Button label="שכפול" icon="copy" variant="ghost" size="sm" onPress={() => void duplicate()} />
          <Button label="מחיקה" icon="trash-2" variant="ghost" size="sm" onPress={() => void remove()} />
        </View>
      ) : null}
      <View style={styles.tip}>
        <Feather name="info" size={14} color={colors.inkSoft} />
        <Text variant="caption" color={colors.inkSoft} style={{ flex: 1 }}>
          שדות כמו &apos;שם הלקוח&apos; ו&apos;תאריך האירוע&apos; מתמלאים לבד מכרטיס הלקוח. מוסיפים שדה דרך &apos;שדה&apos; בעריכת קטע.
        </Text>
      </View>
      <LegalNote />

      {ai ? <AiEditSheet body={body} visible onClose={() => setAi(false)} onAccept={(b) => setBody(renumberDocument(sanitizeDocument(b)))} /> : null}
      {using ? <NewContractSheet visible templateId={id} onClose={() => setUsing(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  panel: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.accentSoft },
  tip: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
});
