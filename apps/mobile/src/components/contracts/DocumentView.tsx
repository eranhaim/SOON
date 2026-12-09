import { StyleSheet, View } from 'react-native';

import { isSignerField, parseDocument, splitFields, type Signature } from '@soon/shared';

import { colors, fonts, radius, shadow, space, textStart } from '@/theme/tokens';

import { Text } from '../Text';
import { SignatureView } from './SignaturePad';

/**
 * A contract laid out as a page. {{fields}} the vendor still has to fill are highlighted in
 * yellow; fields the client fills when signing are shown in wine (or with the value typed so far).
 */
export function DocumentView({
  body,
  values,
  signatures,
  compact,
}: {
  body: string;
  /** Live values for client fields (the signing page). */
  values?: Record<string, string>;
  signatures?: { vendor?: Signature | null; vendorName?: string; client?: Signature | null; clientName?: string };
  compact?: boolean;
}) {
  const blocks = parseDocument(body);
  return (
    <View style={[styles.paper, compact && { padding: space.md }]} testID="contract-document">
      {blocks.length === 0 ? (
        <Text variant="bodySmall" color={colors.inkMuted} align="center">
          המסמך ריק
        </Text>
      ) : null}
      {blocks.map((b, i) => (
        <Text key={i} style={b.kind === 'h1' ? styles.h1 : b.kind === 'h2' ? styles.h2 : styles.p}>
          {splitFields(b.text).map((part, j) => {
            if (!part.field) return part.text;
            const signer = isSignerField(part.text);
            const v = values?.[part.text]?.trim();
            if (signer && v) {
              return (
                <Text key={j} style={styles.filled}>
                  {v}
                </Text>
              );
            }
            return (
              <Text key={j} style={signer ? styles.signer : styles.blank}>
                {` ${part.text} `}
              </Text>
            );
          })}
        </Text>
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

const styles = StyleSheet.create({
  paper: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.sm, ...shadow.sm },
  h1: { fontFamily: fonts.displayBold, fontSize: 22, lineHeight: 30, color: colors.ink, textAlign: 'center', marginBottom: space.sm },
  h2: { fontFamily: fonts.displayBold, fontSize: 16, lineHeight: 24, color: colors.ink, marginTop: space.sm, textAlign: textStart },
  p: { fontFamily: fonts.body, fontSize: 14.5, lineHeight: 24, color: colors.ink, textAlign: textStart },
  blank: { backgroundColor: '#FFF3CD', color: '#7A5A22', fontFamily: fonts.bodyMedium },
  signer: { backgroundColor: colors.accentSoft, color: colors.accent, fontFamily: fonts.bodyMedium },
  filled: { fontFamily: fonts.bodyMedium, color: colors.accentDeep, textDecorationLine: 'underline' },
  sigs: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg, marginTop: space.lg },
  sigArea: { height: 74, justifyContent: 'flex-end', borderBottomWidth: 1, borderBottomColor: colors.ink },
});
