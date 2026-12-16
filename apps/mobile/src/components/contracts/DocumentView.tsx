import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { isSignerField, parseDocument, splitFields, type DocBlock, type Signature } from '@soon/shared';

import { colors, fonts, radius, shadow, space, textStart } from '@/theme/tokens';

import { Text } from '../Text';
import { SignatureView } from './SignaturePad';

/** A fill-in line ("__________") as printed. */
const BLANK_RE = /(_{4,})/;
const LINE = ' '.repeat(16);

/** Plain text with fill-in lines drawn as underlined space. */
function withLines(text: string, key: string | number): ReactNode[] {
  return text.split(BLANK_RE).map((part, i) =>
    i % 2 ? (
      <Text key={`${key}-${i}`} style={styles.line}>
        {LINE}
      </Text>
    ) : (
      part
    ),
  );
}

/**
 * One piece of contract text: values in place of fields, an empty field as a soft chip with its
 * name (or a fill-in line with `lines`), "__________" as a line. Never shows {{ }} marks.
 */
export function RichText({ text, values, lines }: { text: string; values?: Record<string, string>; lines?: boolean }) {
  return (
    <>
      {splitFields(text).flatMap<ReactNode>((part, j) => {
        if (!part.field) return withLines(part.text, j);
        const v = values?.[part.text]?.trim();
        if (v) {
          return [
            <Text key={j} style={styles.value}>
              {v}
            </Text>,
          ];
        }
        const signer = isSignerField(part.text);
        if (lines && !signer) {
          return [
            <Text key={j} style={styles.line}>
              {LINE}
            </Text>,
          ];
        }
        return [
          <Text key={j} style={signer ? styles.signerChip : styles.chip}>
            {` ${part.text} `}
          </Text>,
        ];
      })}
    </>
  );
}

/** A heading or paragraph of the document. */
export function BlockText({ block, values, lines }: { block: DocBlock; values?: Record<string, string>; lines?: boolean }) {
  return (
    <Text style={block.kind === 'h1' ? styles.h1 : block.kind === 'h2' ? styles.h2 : styles.p}>
      <RichText text={block.text} values={values} lines={lines} />
    </Text>
  );
}

/**
 * A contract laid out as a page. Values show in place of fields; a field that is still empty
 * shows as a soft chip with its name (yellow: the vendor's, wine: the client fills it at signing).
 */
export function DocumentView({
  body,
  values,
  signatures,
  compact,
  lines,
}: {
  body: string;
  /** Values for fields (the vendor's values, or what the client typed so far). */
  values?: Record<string, string>;
  signatures?: { vendor?: Signature | null; vendorName?: string; client?: Signature | null; clientName?: string };
  compact?: boolean;
  /** Show empty vendor fields as fill-in lines (as the client sees them). */
  lines?: boolean;
}) {
  const blocks = parseDocument(body);
  return (
    <View style={[docStyles.paper, compact && { padding: space.md }]} testID="contract-document">
      {blocks.length === 0 ? (
        <Text variant="bodySmall" color={colors.inkMuted} align="center">
          המסמך ריק
        </Text>
      ) : null}
      {blocks.map((b, i) => (
        <BlockText key={i} block={b} values={values} lines={lines} />
      ))}
      {signatures ? (
        <View style={styles.sigs}>
          <SigBox label="חתימת נותן השירות" name={signatures.vendorName} sig={signatures.vendor} />
          <SigBox label="חתימת הלקוח" name={signatures.clientName} sig={signatures.client} />
        </View>
      ) : null}
    </View>
  );
}

function SigBox({ label, name, sig }: { label: string; name?: string; sig?: Signature | null }) {
  return (
    <View style={{ flex: 1, minWidth: 140, gap: 4 }}>
      <View style={styles.sigArea}>{sig ? <SignatureView signature={sig} width={150} /> : null}</View>
      <Text variant="caption" color={colors.inkSoft}>
        {name ? `${label} · ${name}` : label}
      </Text>
    </View>
  );
}

export const docStyles = StyleSheet.create({
  paper: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.sm, ...shadow.sm },
});

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.displayBold, fontSize: 22, lineHeight: 30, color: colors.ink, textAlign: 'center', marginBottom: space.sm },
  h2: { fontFamily: fonts.displayBold, fontSize: 16, lineHeight: 24, color: colors.ink, marginTop: space.sm, textAlign: textStart },
  p: { fontFamily: fonts.body, fontSize: 14.5, lineHeight: 24, color: colors.ink, textAlign: textStart },
  value: { fontFamily: fonts.bodyMedium, color: colors.accentDeep },
  chip: { backgroundColor: '#FFF3CD', color: '#7A5A22', fontFamily: fonts.bodyMedium, fontSize: 13 },
  signerChip: { backgroundColor: colors.accentSoft, color: colors.accent, fontFamily: fonts.bodyMedium, fontSize: 13 },
  line: { textDecorationLine: 'underline', color: colors.ink },
  sigs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg, marginTop: space.lg },
  sigArea: { height: 74, justifyContent: 'flex-end', borderBottomWidth: 1, borderBottomColor: colors.ink },
});
