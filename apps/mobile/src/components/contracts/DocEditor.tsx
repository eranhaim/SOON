import Feather from '@expo/vector-icons/Feather';
import { Fragment, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import {
  cleanTitle,
  CONTRACT_FIELDS,
  fieldsIn,
  isSignerField,
  parseDocument,
  renumberDocument,
  sanitizeDocument,
  serializeDocument,
  SIGNER_FIELDS,
  type DocBlock,
} from '@soon/shared';

import { confirm } from '@/lib/confirm';
import { colors, fonts, radius, space, textStart } from '@/theme/tokens';

import { Button } from '../Button';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { Chip, type IconName } from '../ui';
import { BlockText, docStyles } from './DocumentView';

type Kind = DocBlock['kind'];
type Editing = { index: number; isNew: boolean; kind: Kind; text: string };

const TOKEN_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
/** In the edit box a field shows as «label» (no braces); saving turns it back into a field. */
const toEdit = (t: string) => t.replace(TOKEN_RE, '«$1»');
const KIND_LABEL: Record<Kind, string> = { h1: 'כותרת ראשית', h2: 'כותרת סעיף', p: 'פסקה' };
const NEXT_KIND: Record<Kind, Kind> = { p: 'h2', h2: 'h1', h1: 'p' };
/** Only a number ("4." / "4.1"): nothing written yet. */
const ONLY_NUMBER = /^\s*\d{1,2}(\.\d{1,2})?[.)]?\s*$/;
const SIGN_OFF = /ולראיה|על החתום/;
const SECTION_NO = /^(\d{1,2})[.)]\s/;
const STANDARD = [...CONTRACT_FIELDS.map((f) => f.label), ...SIGNER_FIELDS.map((f) => f.label)] as string[];
const EVENT_FIELD = /\{\{\s*(תאריך האירוע|מקום האירוע|שעת התחלה|שעת סיום)\s*\}\}/;

/** Clean text, numbered clauses. */
const tidy = (blocks: DocBlock[]) => renumberDocument(sanitizeDocument(serializeDocument(blocks)));

/** Where new text goes at the end: before a closing "ולראיה באו הצדדים על החתום". */
function endIndex(blocks: DocBlock[]) {
  const last = blocks[blocks.length - 1];
  return last && last.kind === 'p' && SIGN_OFF.test(last.text) ? blocks.length - 1 : blocks.length;
}

/** The clause number for a new paragraph at `at` ("3.4 "), when its section is numbered. */
function clausePrefix(blocks: DocBlock[], at: number): string {
  let section: number | null = null;
  let clause = 0;
  let afterHeading = false;
  for (let i = 0; i < at && i < blocks.length; i++) {
    const b = blocks[i]!;
    afterHeading = false;
    if (b.kind === 'h2') {
      const m = SECTION_NO.exec(b.text);
      section = m ? Number(m[1]) : null;
      clause = 0;
      afterHeading = true;
    } else if (b.kind === 'h1') section = null;
    else if (section != null) {
      const m = /^(\d{1,2})\.(\d{1,2})/.exec(b.text);
      if (m && Number(m[1]) === section) clause = Number(m[2]);
    }
  }
  if (section == null) return '';
  return clause > 0 || afterHeading ? `${section}.${clause + 1} ` : '';
}

function nextSection(blocks: DocBlock[]): number | null {
  let n = 0;
  for (const b of blocks) {
    const m = b.kind === 'h2' ? SECTION_NO.exec(b.text) : null;
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n ? n + 1 : null;
}

/**
 * A new field in the text: a clause "label: {{label}}" after the event details (date, place,
 * hours), or before the closing line when there are none.
 */
export function withFieldClause(body: string, label: string): string {
  const blocks = parseDocument(body);
  let at = -1;
  blocks.forEach((b, i) => {
    if (b.kind === 'p' && EVENT_FIELD.test(b.text)) at = i;
  });
  const pos = at >= 0 ? at + 1 : endIndex(blocks);
  blocks.splice(pos, 0, { kind: 'p', text: `${clausePrefix(blocks, pos)}${label}: {{${label}}}` });
  return renumberDocument(serializeDocument(blocks));
}

/**
 * The contract as a page that is edited in place: tap a heading or paragraph to edit it. Fields
 * show their values (or a soft chip with the field name) and are inserted from a list, so the
 * vendor never types template marks. Every change is cleaned and the clauses are renumbered.
 */
export function DocEditor({
  body,
  onChange,
  values,
  testID = 'contract-document',
}: {
  body: string;
  onChange: (body: string) => void;
  /** Field values to show in place (a contract). Without them fields show by name (a template). */
  values?: Record<string, string>;
  testID?: string;
}) {
  const blocks = useMemo(() => parseDocument(body), [body]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [picker, setPicker] = useState(false);
  const [newField, setNewField] = useState('');
  const [height, setHeight] = useState(96);
  const sel = useRef({ start: 0, end: 0 });

  const choices = useMemo(() => {
    const custom = fieldsIn(body).filter((l) => !STANDARD.includes(l));
    return [...STANDARD, ...custom];
  }, [body]);

  function begin(e: Editing) {
    setEditing(e);
    setPicker(false);
    setHeight(96);
    sel.current = { start: e.text.length, end: e.text.length };
  }

  /** Puts the open edit into the text. Returns the new body and whether the block stayed. */
  function commit(): { next: string; kept: boolean } {
    if (!editing) return { next: body, kept: false };
    const text = editing.text.trim();
    const empty = !text || ONLY_NUMBER.test(text);
    const list = [...blocks];
    if (editing.isNew) {
      if (!empty) list.splice(editing.index, 0, { kind: editing.kind, text });
    } else if (empty) list.splice(editing.index, 1);
    else {
      const old = list[editing.index]!;
      if (old.kind === editing.kind && toEdit(old.text).trim() === text) {
        setEditing(null);
        return { next: body, kept: true };
      }
      list[editing.index] = { kind: editing.kind, text };
    }
    const next = tidy(list);
    if (next !== body) onChange(next);
    setEditing(null);
    setPicker(false);
    return { next, kept: !empty };
  }

  function open(i: number) {
    let list = blocks;
    let target = i;
    if (editing) {
      const before = blocks.length;
      const was = editing;
      list = parseDocument(commit().next);
      if (was.isNew ? i >= was.index : i > was.index) target = i + (list.length - before);
    }
    const b = list[target];
    if (b) begin({ index: target, isNew: false, kind: b.kind, text: toEdit(b.text) });
  }

  function add(kind: Kind, where: 'end' | 'below') {
    let list = blocks;
    let pos = endIndex(blocks);
    if (editing) {
      const was = editing;
      const { next, kept } = commit();
      list = parseDocument(next);
      pos = where === 'below' ? was.index + (kept ? 1 : 0) : endIndex(list);
    }
    const n = kind === 'h2' ? nextSection(list) : null;
    begin({ index: pos, isNew: true, kind, text: kind === 'h2' ? (n ? `${n}. ` : '') : kind === 'p' ? clausePrefix(list, pos) : '' });
  }

  function done() {
    if (!editing) return;
    const was = editing;
    const { next, kept } = commit();
    // A new section heading goes straight on to its first clause.
    if (was.isNew && was.kind === 'h2' && kept) {
      const list = parseDocument(next);
      begin({ index: was.index + 1, isNew: true, kind: 'p', text: clausePrefix(list, was.index + 1) });
    }
  }

  function move(dir: -1 | 1) {
    if (!editing) return;
    if (editing.isNew) {
      setEditing({ ...editing, index: Math.min(Math.max(editing.index + dir, 0), blocks.length) });
      return;
    }
    const text = editing.text.trim();
    const i = editing.index;
    const j = i + dir;
    if (!text || ONLY_NUMBER.test(text) || j < 0 || j >= blocks.length) return;
    const list = [...blocks];
    list[i] = list[j]!;
    list[j] = { kind: editing.kind, text };
    const next = tidy(list);
    onChange(next);
    const moved = parseDocument(next)[j];
    setEditing({ index: j, isNew: false, kind: moved?.kind ?? editing.kind, text: toEdit(moved?.text ?? text) });
  }

  async function remove() {
    const e = editing;
    if (!e) return;
    if (e.isNew) {
      setEditing(null);
      return;
    }
    if (!(await confirm('מחיקת הקטע', 'למחוק את הקטע הזה מהמסמך?', 'מחיקה'))) return;
    onChange(tidy(blocks.filter((_, k) => k !== e.index)));
    setEditing(null);
  }

  function insertField(label: string) {
    if (!editing) return;
    const token = `«${label}»`;
    const t = editing.text;
    const start = Math.min(sel.current.start, t.length);
    const end = Math.min(Math.max(sel.current.end, start), t.length);
    sel.current = { start: start + token.length, end: start + token.length };
    setEditing({ ...editing, text: t.slice(0, start) + token + t.slice(end) });
    setPicker(false);
    setNewField('');
  }

  const newLabel = cleanTitle(newField).slice(0, 40);

  const box = editing ? (
    <View style={styles.box} testID="block-editor">
      <Text variant="caption" color={colors.gold} style={{ fontFamily: fonts.bodyMedium }}>
        {editing.isNew ? `${KIND_LABEL[editing.kind]} חדשה` : KIND_LABEL[editing.kind]}
      </Text>
      <TextInput
        value={editing.text}
        onChangeText={(t) => setEditing((e) => (e ? { ...e, text: t } : e))}
        onSelectionChange={(ev) => (sel.current = ev.nativeEvent.selection)}
        onContentSizeChange={(ev) => {
          // On the web the content size is the box's scrollHeight (padding included, never less
          // than the box itself): add only the 1px borders, or the box grows forever. Native
          // reports the text only, so it gets room for the padding.
          const h = Math.max(96, Math.ceil(ev.nativeEvent.contentSize.height) + (Platform.OS === 'web' ? 2 : 20));
          setHeight((old) => (Math.abs(h - old) > 1 ? h : old));
        }}
        onSubmitEditing={editing.kind === 'p' ? undefined : done}
        multiline={editing.kind === 'p'}
        autoFocus
        style={[styles.input, editing.kind === 'p' ? { height } : styles.inputHeading, { outlineStyle: 'none' } as object]}
        textAlignVertical="top"
        placeholder={editing.kind === 'p' ? 'הטקסט של הסעיף' : 'הכותרת'}
        placeholderTextColor={colors.inkMuted}
        accessibilityLabel={KIND_LABEL[editing.kind]}
        testID="block-input"
      />
      <View style={styles.tools}>
        <Tool icon="plus-circle" label="שדה" on={picker} onPress={() => setPicker(!picker)} testID="block-field" />
        <Tool icon="repeat" label={KIND_LABEL[NEXT_KIND[editing.kind]]} onPress={() => setEditing({ ...editing, kind: NEXT_KIND[editing.kind] })} />
        <Tool icon="arrow-up" label="למעלה" onPress={() => move(-1)} />
        <Tool icon="arrow-down" label="למטה" onPress={() => move(1)} />
        <Tool icon="corner-down-left" label="פסקה מתחת" onPress={() => add('p', 'below')} />
        <Tool icon="trash-2" label="מחיקה" danger onPress={() => void remove()} />
        <Button label="סיום" icon="check" size="sm" style={styles.done} onPress={done} testID="block-done" />
      </View>
      {picker ? (
        <View style={{ gap: space.sm }}>
          <Text variant="caption" color={colors.inkSoft}>
            {values ? 'השדה ייכנס במקום הסמן, עם הערך מהפרטים שלמעלה.' : 'השדה ייכנס במקום הסמן ויתמלא לבד בכל חוזה מהתבנית.'}
          </Text>
          <View style={styles.chips}>
            {choices.map((l) => (
              <Chip key={l} label={isSignerField(l) ? `${l} (ימולא בחתימה)` : l} onPress={() => insertField(l)} />
            ))}
          </View>
          <View style={styles.newField}>
            <View style={{ flex: 1 }}>
              <TextField label="שדה חדש" value={newField} onChangeText={setNewField} placeholder="למשל: מספר מוזמנים" onSubmitEditing={() => newLabel && insertField(newLabel)} />
            </View>
            <Button label="הוספה" size="sm" variant="soft" disabled={!newLabel} onPress={() => insertField(newLabel)} />
          </View>
        </View>
      ) : null}
    </View>
  ) : null;

  return (
    <View style={docStyles.paper} testID={testID}>
      {blocks.length === 0 && !editing ? (
        <Text variant="bodySmall" color={colors.inkMuted} align="center">
          המסמך ריק. הוסיפו סעיף או פסקה.
        </Text>
      ) : null}
      {blocks.map((b, i) => (
        <Fragment key={i}>
          {editing?.isNew && editing.index === i ? box : null}
          {editing && !editing.isNew && editing.index === i ? (
            box
          ) : (
            <Pressable onPress={() => open(i)} accessibilityRole="button" accessibilityHint="עריכת הקטע" style={({ pressed }) => [styles.block, pressed && styles.pressed]}>
              <BlockText block={b} values={values} />
            </Pressable>
          )}
        </Fragment>
      ))}
      {editing?.isNew && editing.index >= blocks.length ? box : null}
      <View style={styles.addRow}>
        <Button label="סעיף" icon="plus" size="sm" variant="ghost" onPress={() => add('h2', 'end')} testID="add-section" />
        <Button label="פסקה" icon="plus" size="sm" variant="ghost" onPress={() => add('p', 'end')} testID="add-paragraph" />
      </View>
    </View>
  );
}

function Tool({ icon, label, onPress, on, danger, testID }: { icon: IconName; label: string; onPress: () => void; on?: boolean; danger?: boolean; testID?: string }) {
  const fg = danger ? colors.danger : on ? colors.inverse : colors.ink;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.tool, on && styles.toolOn]} testID={testID}>
      <Feather name={icon} size={14} color={fg} />
      <Text variant="caption" color={fg} style={{ fontFamily: fonts.bodyMedium }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { borderRadius: radius.sm, marginHorizontal: -6, paddingHorizontal: 6, paddingVertical: 2 },
  pressed: { backgroundColor: colors.offWhite },
  box: { gap: space.sm, padding: space.sm + 2, marginHorizontal: -6, borderRadius: radius.sm, backgroundColor: colors.offWhite, borderWidth: 1, borderColor: colors.goldLight },
  input: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 24,
    color: colors.ink,
    textAlign: textStart,
    writingDirection: 'rtl',
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.sm + 2,
  },
  inputHeading: { fontFamily: fonts.displayBold, fontSize: 16, minHeight: 48 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  toolOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  done: { minHeight: 34, paddingHorizontal: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  newField: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  addRow: { flexDirection: 'row', gap: space.sm, justifyContent: 'center', marginTop: space.sm, flexWrap: 'wrap' },
});
