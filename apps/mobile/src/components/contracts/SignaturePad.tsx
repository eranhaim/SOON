import { useEffect, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import type { Signature } from '@soon/shared';

import { colors, fonts, radius, space } from '@/theme/tokens';

import { Text } from '../Text';

const INK = '#1d1410';
const HEIGHT = 180;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Points → a smooth SVG path (quadratic curves through the midpoints). */
function toPath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return '';
  const [p0] = pts;
  if (pts.length === 1) return `M${r1(p0!.x)} ${r1(p0!.y)} L${r1(p0!.x + 0.5)} ${r1(p0!.y + 0.5)}`;
  let d = `M${r1(p0!.x)} ${r1(p0!.y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    d += ` Q${r1(a.x)} ${r1(a.y)} ${r1((a.x + b.x) / 2)} ${r1((a.y + b.y) / 2)}`;
  }
  const last = pts[pts.length - 1]!;
  return `${d} L${r1(last.x)} ${r1(last.y)}`;
}

/**
 * A box to sign in with a finger or the mouse. Calls onChange with the drawing (or null when
 * cleared). Works on web and on phones (react-native-svg + PanResponder).
 */
export function SignaturePad({ onChange, label = 'חתמו כאן' }: { onChange: (s: Signature | null) => void; label?: string }) {
  const [paths, setPaths] = useState<string[]>([]);
  const [live, setLive] = useState('');
  const pts = useRef<{ x: number; y: number }[]>([]);
  const width = useRef(320);
  const done = useRef<string[]>([]);
  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  }, [onChange]);

  const point = (e: GestureResponderEvent) => ({
    x: Math.max(0, Math.min(width.current, e.nativeEvent.locationX)),
    y: Math.max(0, Math.min(HEIGHT, e.nativeEvent.locationY)),
  });

  function finish() {
    if (!pts.current.length) return;
    const d = toPath(pts.current);
    pts.current = [];
    setLive('');
    if (done.current.length >= 60) return;
    done.current = [...done.current, d];
    setPaths(done.current);
    cb.current({ width: Math.round(width.current), height: HEIGHT, paths: done.current });
  }

  // The handlers read refs only inside touch events, never during render.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: (e) => {
        pts.current = [point(e)];
        setLive(toPath(pts.current));
      },
      onPanResponderMove: (e) => {
        const p = point(e);
        const last = pts.current[pts.current.length - 1];
        if (last && Math.abs(last.x - p.x) + Math.abs(last.y - p.y) < 1.5) return;
        pts.current.push(p);
        setLive(toPath(pts.current));
      },
      onPanResponderRelease: () => finish(),
      onPanResponderTerminate: () => finish(),
    }),
  );

  function clear() {
    done.current = [];
    setPaths([]);
    setLive('');
    cb.current(null);
  }

  const empty = !paths.length && !live;
  return (
    <View style={{ gap: space.xs }}>
      <View
        style={[styles.pad, Platform.OS === 'web' ? ({ touchAction: 'none', cursor: 'crosshair', userSelect: 'none' } as object) : null]}
        onLayout={(e: LayoutChangeEvent) => (width.current = e.nativeEvent.layout.width)}
        accessibilityLabel="אזור חתימה"
        testID="signature-pad"
        {...responder.panHandlers}>
        <Svg width="100%" height={HEIGHT} pointerEvents="none">
          {paths.map((d, i) => (
            <Path key={i} d={d} stroke={INK} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {live ? <Path d={live} stroke={INK} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
        </Svg>
        <View style={styles.baseline} pointerEvents="none" />
        {empty ? (
          <Text variant="bodySmall" color={colors.inkMuted} style={styles.hint} pointerEvents="none">
            {label}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="caption" color={colors.inkMuted}>
          ציירו את החתימה עם האצבע או העכבר
        </Text>
        <Pressable onPress={clear} hitSlop={8} accessibilityRole="button" disabled={empty}>
          <Text variant="caption" color={empty ? colors.inkMuted : colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
            ניקוי
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Shows a saved drawing, scaled to the given width. */
export function SignatureView({ signature, width = 200 }: { signature: Signature; width?: number }) {
  const h = (signature.height / signature.width) * width;
  return (
    <Svg width={width} height={h} viewBox={`0 0 ${signature.width} ${signature.height}`}>
      {signature.paths.map((d, i) => (
        <Path key={i} d={d} stroke={INK} strokeWidth={2.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  pad: {
    height: HEIGHT,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.stoneDeep,
    overflow: 'hidden',
  },
  baseline: { position: 'absolute', left: 24, right: 24, bottom: 42, height: 1, backgroundColor: colors.line },
  hint: { position: 'absolute', bottom: 16, alignSelf: 'center' },
});
