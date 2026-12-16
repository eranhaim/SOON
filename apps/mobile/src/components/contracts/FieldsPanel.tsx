import Feather from '@expo/vector-icons/Feather';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions } from 'react-native';

import {
  cleanTitle,
  CONTRACT_FIELD_LABELS as F,
  dateHe,
  effectiveFields,
  FIELD_GROUP_LABELS,
  fieldInfo,
  fieldsIn,
  formatAgorot,
  missingFields,
  parseDateHe,
  parseMoney,
  parseTimeHe,
  todayIso,
  type FieldGroup,
  type FieldInfo,
} from '@soon/shared';

import { colors, fonts, hairline, radius, space } from '@/theme/tokens';

import { Button } from '../Button';
import { MonthCalendar } from '../MonthCalendar';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { CheckRow } from './CheckRow';

const ORDER: FieldGroup[] = ['client', 'event', 'money', 'custom', 'business', 'signer'];
/** Filled in by itself on the day the contract is sent. */
const HIDDEN = new Set<string>([F.today]);
const MISSING_BG = '#FFF9E6';
const MISSING_LINE = '#E8C77A';

/** "1930" / "19.30" / "19" → "19:30" / "19:00"; anything else stays as typed. */
function normalTime(v: string): string {
  const t = v.trim();
  const compact = /^(\d{1,2})(\d{2})$/.exec(t);
  return parseTimeHe(compact ? `${compact[1]}:${compact[2]}` : t) ?? v;
}

/**
 * The details of one contract, grouped like the client card. The vendor fills them once and
 * every place in the text that uses them shows the value. Empty ones are marked; sending with
 * empty ones is allowed after a warning.
 */
export function FieldsPanel({
  body,
  defaults,
  fields,
  onChange,
  onAddField,
  lead,
  sync,
  onSync,
  leadUpdated,
  onRefill,
  refilling,
}: {
  body: string;
  defaults: Record<string, string>;
  /** The vendor's own values ("" = leave empty). */
  fields: Record<string, string>;
  onChange: (fields: Record<string, string>) => void;
  /** A new field of the vendor's own: the parent puts it in the text too. */
  onAddField: (label: string, value: string) => void;
  lead: { id: string; name: string } | null;
  sync: boolean;
  onSync: (v: boolean) => void;
  leadUpdated: string[];
  onRefill?: () => void;
  refilling?: boolean;
}) {
  const values = useMemo(() => effectiveFields(defaults, fields), [defaults, fields]);
  const labels = useMemo(() => fieldsIn(body).filter((l) => !HIDDEN.has(l)), [body]);
  const missing = useMemo(() => new Set(missingFields(body, values).filter((l) => !HIDDEN.has(l))), [body, values]);
  const groups = useMemo(() => {
    const by = new Map<FieldGroup, FieldInfo[]>();
    for (const l of labels) {
      const info = fieldInfo(l);
      by.set(info.group, [...(by.get(info.group) ?? []), info]);
    }
    return ORDER.filter((g) => by.has(g)).map((g) => ({ group: g, items: by.get(g)! }));
  }, [labels]);
  const businessDone = !labels.some((l) => fieldInfo(l).group === 'business' && missing.has(l));
  const [businessOpen, setBusinessOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newValue, setNewValue] = useState('');

  const set = (label: string, v: string) => onChange({ ...fields, [label]: v });
  const unset = (label: string) => {
    const next = { ...fields };
    delete next[label];
    onChange(next);
  };

  const label = cleanTitle(newLabel).slice(0, 40);
  const taken = labels.includes(label);
  function add() {
    if (!label || taken) return;
    onAddField(label, newValue.trim());
    setAdding(false);
    setNewLabel('');
    setNewValue('');
  }

  return (
    <View style={styles.wrap} testID="contract-fields">
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="h3">פרטי החוזה</Text>
          <Text variant="caption" color={colors.inkSoft}>
            ממלאים פעם אחת, והפרטים נכנסים לכל המקומות בחוזה.
          </Text>
        </View>
        <View style={[styles.count, missing.size ? styles.countMissing : styles.countDone]} testID="missing-count">
          <Feather name={missing.size ? 'alert-circle' : 'check-circle'} size={14} color={missing.size ? '#7A5A22' : colors.success} />
          <Text variant="caption" color={missing.size ? '#7A5A22' : colors.success} style={{ fontFamily: fonts.bodyMedium }}>
            {missing.size ? (missing.size === 1 ? 'חסר פרט אחד' : `חסרים ${missing.size} פרטים`) : 'הכל מולא'}
          </Text>
        </View>
      </View>

      {labels.length === 0 ? (
        <Text variant="bodySmall" color={colors.inkSoft}>
          {'אין עדיין שדות במסמך. אפשר להוסיף שדה כאן, או דרך "שדה" בעריכת קטע.'}
        </Text>
      ) : null}

      {groups.map(({ group, items }) => {
        const collapsed = group === 'business' && businessDone && !businessOpen;
        return (
          <View key={group} style={styles.group}>
            {group === 'business' && businessDone ? (
              <Pressable onPress={() => setBusinessOpen(!businessOpen)} accessibilityRole="button" accessibilityState={{ expanded: !collapsed }} style={styles.groupHead}>
                <Text variant="eyebrow" color={colors.gold}>
                  {FIELD_GROUP_LABELS[group]}
                </Text>
                <Text variant="caption" color={colors.inkSoft} style={{ flex: 1 }}>
                  {collapsed ? 'מולא מפרטי העסק · הצגה' : 'הסתרה'}
                </Text>
                <Feather name={collapsed ? 'chevron-down' : 'chevron-up'} size={16} color={colors.inkSoft} />
              </Pressable>
            ) : (
              <Text variant="eyebrow" color={colors.gold}>
                {FIELD_GROUP_LABELS[group]}
              </Text>
            )}
            {group === 'signer' ? (
              <Text variant="caption" color={colors.inkSoft}>
                אפשר להשאיר ריק — הלקוח ימלא בחתימה.
              </Text>
            ) : null}
            {collapsed ? null : (
              <View style={styles.grid}>
                {items.map((info) => (
                  <FieldInput
                    key={info.label}
                    info={info}
                    value={values[info.label] ?? ''}
                    missing={missing.has(info.label)}
                    onChange={(v) => set(info.label, v)}
                    note={
                      info.label === F.balance ? (
                        F.balance in fields ? (
                          <Pressable onPress={() => unset(F.balance)} accessibilityRole="button" hitSlop={6}>
                            <Text variant="caption" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
                              לחשב לבד מהמחיר והמקדמה
                            </Text>
                          </Pressable>
                        ) : (
                          <Text variant="caption" color={colors.inkMuted}>
                            מחושב לבד: המחיר פחות המקדמה.
                          </Text>
                        )
                      ) : null
                    }
                  />
                ))}
              </View>
            )}
          </View>
        );
      })}

      {adding ? (
        <View style={styles.addBox}>
          <Text variant="label">שדה חדש</Text>
          <View style={styles.grid}>
            <View style={styles.cell}>
              <TextField label="שם השדה" value={newLabel} onChangeText={setNewLabel} placeholder="למשל: מספר מוזמנים" autoFocus error={taken ? 'כבר יש שדה בשם הזה' : undefined} testID="new-field-label" />
            </View>
            <View style={styles.cell}>
              <TextField label="הערך" value={newValue} onChangeText={setNewValue} placeholder="אפשר גם להשאיר ריק" onSubmitEditing={add} testID="new-field-value" />
            </View>
          </View>
          <Text variant="caption" color={colors.inkSoft}>
            השדה ייכנס כסעיף אחרי פרטי האירוע. אפשר להזיז אותו או לשנות את הנוסח בעריכת המסמך.
          </Text>
          <View style={styles.row}>
            <Button label="הוספה לחוזה" size="sm" icon="plus" disabled={!label || taken} onPress={add} testID="add-field-save" />
            <Button label="ביטול" size="sm" variant="ghost" onPress={() => setAdding(false)} />
          </View>
        </View>
      ) : null}

      <View style={styles.row}>
        {!adding ? <Button label="הוספת שדה" icon="plus" size="sm" variant="soft" onPress={() => setAdding(true)} testID="add-field" /> : null}
        {lead && onRefill ? <Button label="מילוי מחדש מכרטיס הלקוח" icon="refresh-cw" size="sm" variant="ghost" loading={refilling} onPress={onRefill} testID="refill-contract" /> : null}
      </View>

      {lead ? (
        <View style={{ gap: 4 }}>
          <CheckRow checked={sync} onChange={onSync} testID="sync-lead">
            לעדכן גם בכרטיס הלקוח ({lead.name})
          </CheckRow>
          {sync && leadUpdated.length ? (
            <Text variant="caption" color={colors.success}>
              עודכן בכרטיס הלקוח: {leadUpdated.join(', ')}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const KEYBOARD: Partial<Record<FieldInfo['kind'], KeyboardTypeOptions>> = {
  phone: 'phone-pad',
  email: 'email-address',
  id: 'number-pad',
  money: 'decimal-pad',
  time: 'numbers-and-punctuation',
};
const PLACEHOLDER: Partial<Record<FieldInfo['kind'], string>> = { money: 'למשל 12,000', time: 'למשל 19:30', phone: '050-0000000', email: 'name@example.com' };

function FieldInput({ info, value, missing, onChange, note }: { info: FieldInfo; value: string; missing: boolean; onChange: (v: string) => void; note?: ReactNode }) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const ltr = info.kind === 'phone' || info.kind === 'email' || info.kind === 'id' || info.kind === 'time';
  const mark = missing && !focused ? styles.missing : null;

  if (info.kind === 'date') return <DateInput info={info} value={value} missing={missing} onChange={onChange} />;

  return (
    <View style={info.kind === 'long' ? styles.full : styles.cell}>
      <TextField
        label={info.signer ? `${info.label} (לא חובה)` : info.label}
        value={info.kind === 'money' && focused ? draft : value}
        onChangeText={(t) => {
          if (info.kind === 'money') setDraft(t);
          onChange(t);
        }}
        onFocus={() => {
          setFocused(true);
          if (info.kind === 'money') {
            const a = parseMoney(value);
            setDraft(a != null ? String(a / 100) : value);
          }
        }}
        onBlur={() => {
          setFocused(false);
          if (info.kind === 'money') {
            const a = parseMoney(draft);
            if (a != null) onChange(formatAgorot(a));
          } else if (info.kind === 'time' && value.trim()) {
            const t = normalTime(value);
            if (t !== value) onChange(t);
          } else if (value !== value.trim()) onChange(value.trim());
        }}
        ltr={ltr}
        keyboardType={KEYBOARD[info.kind]}
        autoCapitalize={info.kind === 'email' ? 'none' : undefined}
        autoCorrect={info.kind === 'text' || info.kind === 'long'}
        multiline={info.kind === 'long'}
        placeholder={PLACEHOLDER[info.kind] ?? (missing ? 'חסר' : undefined)}
        style={[info.kind === 'long' ? styles.long : null, mark]}
        testID={`field-${info.label}`}
      />
      {note}
    </View>
  );
}

function DateInput({ info, value, missing, onChange }: { info: FieldInfo; value: string; missing: boolean; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const iso = parseDateHe(value);
  const [month, setMonth] = useState(iso ?? todayIso());
  return (
    <View style={styles.cell}>
      <Text variant="caption" color={colors.inkSoft} style={styles.label}>
        {info.label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${info.label}: ${value || 'בחירת תאריך'}`}
        onPress={() => {
          setMonth(iso ?? todayIso());
          setOpen(true);
        }}
        style={[styles.dateBox, missing ? styles.missing : null]}
        testID={`field-${info.label}`}>
        <Text variant="body" color={value ? colors.ink : colors.inkMuted} style={{ flex: 1 }}>
          {value || 'בחירת תאריך'}
        </Text>
        <Feather name="calendar" size={18} color={colors.inkSoft} />
      </Pressable>
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={info.label}
        footer={
          value ? (
            <Button
              variant="ghost"
              label="ניקוי התאריך"
              style={{ flex: 1 }}
              onPress={() => {
                onChange('');
                setOpen(false);
              }}
            />
          ) : undefined
        }>
        <MonthCalendar
          month={month}
          onMonthChange={setMonth}
          selected={iso}
          onSelect={(d) => {
            onChange(dateHe(d));
            setOpen(false);
          }}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: hairline, borderColor: colors.line },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  count: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  countMissing: { backgroundColor: '#FFF3CD' },
  countDone: { backgroundColor: colors.successSoft },
  group: { gap: space.sm },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm + 4 },
  cell: { flexGrow: 1, flexBasis: 220, gap: 4 },
  full: { flexBasis: '100%', gap: 4 },
  long: { minHeight: 88, textAlignVertical: 'top' },
  missing: { backgroundColor: MISSING_BG, borderColor: MISSING_LINE },
  label: { fontFamily: fonts.bodyMedium, paddingHorizontal: 4 },
  dateBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 52,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    borderWidth: hairline,
    borderColor: colors.line,
    borderRadius: radius.md,
    marginTop: 2,
  },
  addBox: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
});
