/**
 * Form parts shared by vendor sign-up and the storefront editor:
 * service regions (with "all of Israel"), price (or "no price"), About text with "help me write"
 * (tone choice and "נוסח אחר"), and the category picker with search and "אחר" + free text.
 */
import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  CUSTOM_CATEGORY_MAX,
  CUSTOM_CATEGORY_MIN,
  OTHER_CATEGORY,
  REGIONS,
  VENDOR_BUSINESS_CATEGORIES,
  VENDOR_CATEGORIES,
  type AboutTone,
  type RegionSlug,
} from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { PressableScale } from './motion';
import { Text } from './Text';
import { TextField } from './TextField';
import { Chip, ChipGroup } from './ui';

const ALL_REGIONS = REGIONS.map((r) => r.slug);

/** Region chips with "כל הארץ" first (selects every region). */
export function RegionPicker({ value, onChange }: { value: RegionSlug[]; onChange: (v: RegionSlug[]) => void }) {
  const all = ALL_REGIONS.every((r) => value.includes(r));
  return (
    <ChipGroup>
      <Chip label="כל הארץ" selected={all} onPress={() => onChange(all ? [] : [...ALL_REGIONS])} />
      {REGIONS.map((r) => (
        <Chip
          key={r.slug}
          label={r.he}
          selected={!all && value.includes(r.slug)}
          onPress={() => {
            if (all) return onChange([r.slug]);
            onChange(value.includes(r.slug) ? value.filter((x) => x !== r.slug) : [...value, r.slug]);
          }}
        />
      ))}
    </ChipGroup>
  );
}

const OTHER = VENDOR_BUSINESS_CATEGORIES.find((c) => c.slug === OTHER_CATEGORY)!;

/** The "מה התחום שלכם?" text, or an error to show. Null when it is fine (or not needed). */
export function customCategoryError(category: string | undefined, custom: string): string | null {
  if (category !== OTHER_CATEGORY) return null;
  const n = custom.trim().length;
  if (n < CUSTOM_CATEGORY_MIN) return 'כתבו מה התחום שלכם';
  if (n > CUSTOM_CATEGORY_MAX) return `עד ${CUSTOM_CATEGORY_MAX} תווים`;
  return null;
}

/**
 * Category chips with a search box (there are many categories). "אחר" is always last; choosing it
 * opens "מה התחום שלכם?" (2–40 characters), which couples then see as the vendor's field.
 */
export function CategoryPicker({
  value,
  onChange,
  custom = '',
  onCustomChange,
  customError,
}: {
  value: string | undefined;
  onChange: (slug: string) => void;
  custom?: string;
  onCustomChange?: (text: string) => void;
  customError?: string;
}) {
  const [q, setQ] = useState('');
  const term = q.trim();
  const list = term ? VENDOR_CATEGORIES.filter((c) => c.he.includes(term) || c.slug.includes(term.toLowerCase())) : VENDOR_CATEGORIES;
  const other = value === OTHER_CATEGORY;
  return (
    <View style={{ gap: space.sm }}>
      <TextField label="חיפוש תחום" value={q} onChangeText={setQ} placeholder="למשל: צילום, DJ, פרחים" />
      <ChipGroup>
        {list.map((c) => (
          <Chip key={c.slug} label={c.he} selected={value === c.slug} onPress={() => onChange(c.slug)} />
        ))}
        {onCustomChange ? <Chip label={OTHER.he} selected={other} onPress={() => onChange(OTHER.slug)} /> : null}
      </ChipGroup>
      {list.length === 0 ? (
        <Text variant="caption" color={colors.inkMuted}>
          {onCustomChange ? 'לא מצאנו תחום כזה. נסו מילה אחרת, או בחרו ״אחר״ וכתבו אותו בעצמכם.' : 'לא מצאנו תחום כזה. נסו מילה אחרת.'}
        </Text>
      ) : null}
      {other && onCustomChange ? (
        <TextField
          label="מה התחום שלכם?"
          value={custom}
          onChangeText={onCustomChange}
          placeholder="למשל: קעקועי חינה, סדנת קוקטיילים"
          maxLength={CUSTOM_CATEGORY_MAX}
          error={customError}
        />
      ) : null}
      {other && onCustomChange && !customError ? (
        <Text variant="caption" color={colors.inkMuted}>
          כך זוגות יראו את התחום שלכם בעמוד העסק ובחיפוש.
        </Text>
      ) : null}
    </View>
  );
}

/** From / to price, or "don't show a price" (couples then see "price on request"). */
export function PriceFields({
  from,
  to,
  hidden,
  onChange,
  errorFrom,
  errorTo,
}: {
  from: string;
  to: string;
  hidden: boolean;
  onChange: (v: { from: string; to: string; hidden: boolean }) => void;
  errorFrom?: string;
  errorTo?: string;
}) {
  return (
    <View style={{ gap: space.sm }}>
      <Chip
        label="לא לציין מחיר (יוצג ״מחיר לפי פנייה״)"
        selected={hidden}
        onPress={() => onChange({ from: '', to: '', hidden: !hidden })}
      />
      {!hidden ? (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <TextField
              label="מחיר החל מ־ (₪)"
              ltr
              keyboardType="number-pad"
              value={from}
              onChangeText={(v) => onChange({ from: v, to, hidden })}
              error={errorFrom}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label="עד (₪)" ltr keyboardType="number-pad" value={to} onChangeText={(v) => onChange({ from, to: v, hidden })} error={errorTo} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

const TONES: { key: AboutTone; label: string }[] = [
  { key: 'warm', label: 'חם ואישי' },
  { key: 'pro', label: 'מקצועי ותמציתי' },
  { key: 'light', label: 'צעיר וקליל' },
];

/**
 * About text with "עזרה בכתיבה": the vendor's own words become a full text in the tone they pick.
 * "נוסח אחר" asks again from the same words and sends the current text, so the next one is different.
 */
export function AboutField({
  value,
  onChange,
  facts,
  error,
  footer,
}: {
  value: string;
  onChange: (v: string) => void;
  facts: { businessName: string; category: string | undefined; customCategory?: string; regions: RegionSlug[] };
  error?: string;
  footer?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [helpError, setHelpError] = useState<string>();
  const [tone, setTone] = useState<AboutTone>('warm');
  /** The vendor's words the last text was written from, and that text. */
  const [draft, setDraft] = useState<{ notes: string; text: string } | null>(null);
  const canHelp =
    facts.businessName.trim().length >= 2 && Boolean(facts.category) && !customCategoryError(facts.category, facts.customCategory ?? '');
  // Still showing the text we wrote (not edited since): the next press asks for a different version.
  const showingDraft = draft !== null && draft.text === value;

  async function write(notes: string, previous?: string) {
    if (!facts.category) return;
    setHelpError(undefined);
    setBusy(true);
    try {
      const r = await api<{ text: string }>('/api/vendors/about-draft', {
        method: 'POST',
        json: {
          businessName: facts.businessName,
          category: facts.category,
          customCategory: facts.category === OTHER_CATEGORY ? facts.customCategory?.trim() || null : null,
          regions: facts.regions,
          notes,
          tone,
          previous,
        },
      });
      setDraft({ notes, text: r.text });
      onChange(r.text);
    } catch (err) {
      setHelpError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const help = () => (showingDraft ? write(draft.notes, value) : write(value));
  const label = busy ? 'כותבים…' : showingDraft ? 'נוסח אחר' : value.trim() ? 'השלמה לטקסט מלא' : 'עזרה בכתיבה';

  return (
    <View style={{ gap: 6 }}>
      <TextField
        label="אודות העסק"
        value={value}
        onChangeText={onChange}
        multiline
        placeholder="כתבו כמה מילים: מה מיוחד בכם, הסגנון, מה הזוגות מקבלים…"
        style={{ minHeight: 140, textAlignVertical: 'top' }}
        maxLength={4000}
        error={error}
      />
      <View style={styles.toneRow}>
        <Text variant="caption" color={colors.inkSoft}>
          סגנון:
        </Text>
        <ChipGroup>
          {TONES.map((t) => (
            <Chip key={t.key} label={t.label} selected={tone === t.key} onPress={() => setTone(t.key)} />
          ))}
        </ChipGroup>
      </View>
      <PressableScale
        accessibilityRole="button"
        disabled={!canHelp || busy}
        onPress={help}
        style={[styles.help, (!canHelp || busy) && { opacity: 0.5 }]}>
        <Feather name={showingDraft ? 'refresh-cw' : 'feather'} size={15} color={colors.accent} />
        <Text variant="label" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
          {label}
        </Text>
      </PressableScale>
      <Text variant="caption" color={colors.inkMuted}>
        {showingDraft
          ? 'אפשר לערוך את הטקסט כאן. לא מתאים? בחרו סגנון אחר ולחצו ״נוסח אחר״.'
          : 'כתבו במילים שלכם מה מיוחד בכם ולחצו. נכתוב מזה טקסט מלא, ואתם יכולים לערוך אותו.'}
      </Text>
      {helpError ? (
        <Text variant="caption" color={colors.danger}>
          {helpError}
        </Text>
      ) : null}
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md },
  toneRow: { gap: 6 },
  help: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.accentSoft,
  },
});
