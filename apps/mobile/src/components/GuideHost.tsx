import Feather from '@expo/vector-icons/Feather';
import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { I18nManager, Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import { api } from '@/lib/api';
import { getFlag, setFlag } from '@/lib/flags';
import { GUIDES, guideFor, type Guide } from '@/lib/guides';
import { useSessionUser } from '@/lib/session';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

import { Button } from './Button';
import { measureGuideTarget, type GuideRect } from './GuideTarget';
import { Text } from './Text';

// ---------- which guides this user has seen ----------
//
// The server keeps the list (GET/PATCH /api/me/guides), so guides show once per user on any device.
// The device keeps a copy to decide fast, plus changes the server has not confirmed yet ("pending":
// sent on the next sync). Lists saved by older versions (device only) are sent once, then kept in sync.

type ServerGuides = { off: boolean; seen: string[] };
type Pending = { seen: string[]; off?: true; reset?: true };
type Cache = { v: 2; off: boolean; seen: string[]; pending?: Pending };
type Known = { off: boolean; seen: Set<string>; at: number };

const KNOWN_KEYS = new Set(GUIDES.map((g) => g.key));
/** Server state younger than this is trusted without asking again. */
const FRESH_MS = 10 * 60_000;
const cacheKey = (userId: string) => `soon.guides.${userId}`;
const known = new Map<string, Known>();
const queues = new Map<string, Promise<unknown>>();

const cleanKeys = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === 'string' && KNOWN_KEYS.has(k)))] : []);
const hasPending = (p: Pending | undefined): p is Pending => !!p && (p.seen.length > 0 || !!p.off || !!p.reset);

async function readCache(userId: string): Promise<Cache> {
  try {
    const raw = await getFlag(cacheKey(userId));
    const m = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
    if (!m || typeof m !== 'object') return { v: 2, off: false, seen: [] };
    const seen = cleanKeys(m.seen);
    if (m.v !== 2) return { v: 2, off: Boolean(m.off), seen, pending: { seen, ...(m.off ? { off: true as const } : {}) } };
    const p = m.pending as Partial<Pending> | undefined;
    const pending: Pending | undefined = p
      ? { seen: cleanKeys(p.seen), ...(p.off ? { off: true as const } : {}), ...(p.reset ? { reset: true as const } : {}) }
      : undefined;
    return { v: 2, off: Boolean(m.off), seen, ...(hasPending(pending) ? { pending } : {}) };
  } catch {
    return { v: 2, off: false, seen: [] };
  }
}

/** One sync at a time per user, so device writes never race. */
function serial<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(userId) ?? Promise.resolve()).then(fn, fn);
  queues.set(
    userId,
    next.catch(() => undefined),
  );
  return next;
}

/**
 * Applies `change` to the device copy, then sends anything pending to the server (or just reads
 * it) and keeps the answer. Offline: the device copy stands and pending changes wait. Never throws.
 */
function sync(userId: string, change?: (c: Cache) => Cache): Promise<Known> {
  return serial(userId, async () => {
    let c = await readCache(userId);
    if (change) {
      c = change(c);
      await setFlag(cacheKey(userId), JSON.stringify(c));
    }
    let ok = false;
    try {
      const p = c.pending;
      const s = hasPending(p)
        ? await api<ServerGuides>('/api/me/guides', {
            method: 'PATCH',
            json: { ...(p.reset ? { reset: true } : {}), ...(p.seen.length ? { seen: p.seen } : {}), ...(p.off ? { off: true } : {}) },
          })
        : await api<ServerGuides>('/api/me/guides');
      c = { v: 2, off: s.off, seen: cleanKeys(s.seen) };
      await setFlag(cacheKey(userId), JSON.stringify(c));
      ok = true;
    } catch {
      // Offline or signed out: try again on the next screen.
    }
    const k: Known = { off: c.off || !!c.pending?.off, seen: new Set([...c.seen, ...(c.pending?.seen ?? [])]), at: ok ? Date.now() : 0 };
    known.set(userId, k);
    return k;
  });
}

/** Whether to show guide `key` now. Seen on this device: no network. Otherwise asks the server first. */
async function shouldShow(userId: string, key: string): Promise<boolean> {
  const k = known.get(userId);
  if (k && (k.off || k.seen.has(key))) return false;
  if (k && Date.now() - k.at < FRESH_MS) return true;
  if (!k) {
    const c = await readCache(userId);
    if (c.off || c.pending?.off || c.seen.includes(key) || c.pending?.seen.includes(key)) {
      void sync(userId); // refresh in the background (a reset on another device, older lists)
      return false;
    }
  }
  const fresh = await sync(userId);
  return !fresh.off && !fresh.seen.has(key);
}

function markSeen(userId: string, key: string, allOff: boolean) {
  const k = known.get(userId);
  known.set(userId, { off: (k?.off ?? false) || allOff, seen: new Set([...(k?.seen ?? []), key]), at: k?.at ?? 0 });
  void sync(userId, (c) => ({
    v: 2,
    off: c.off || allOff,
    seen: [...new Set([...c.seen, key])],
    pending: {
      ...c.pending,
      seen: [...new Set([...(c.pending?.seen ?? []), key])],
      ...(allOff || c.pending?.off ? { off: true as const } : {}),
    },
  }));
}

/** Show the guides again (from the profile / settings), on every device. Never throws. */
export async function resetGuides(userId: string) {
  known.set(userId, { off: false, seen: new Set(), at: 0 });
  await sync(userId, () => ({ v: 2, off: false, seen: [], pending: { seen: [], reset: true } }));
}

// ---------- the guide on screen ----------

/**
 * First-visit guide for the current screen (see lib/guides). Mounted once in the root layout.
 * Steps with a target spotlight it (coach marks); the others show as a centred card.
 * "דלג על ההדרכה" skips this screen; "לא להציג יותר הדרכות" turns all of them off.
 */
export function GuideHost() {
  const path = usePathname();
  const { user, role } = useSessionUser();
  const userId = user?.id ?? null;
  // The guide is tied to the screen it opened on, so it never shows on another screen.
  const [shown, setShown] = useState<{ path: string; guide: Guide } | null>(null);
  const [step, setStep] = useState(0);
  const guide = shown && shown.path === path ? shown.guide : null;

  useEffect(() => {
    const g = userId ? guideFor(path, role) : null;
    if (!g || !userId) return;
    let alive = true;
    // Let the screen appear (and settle) first.
    const t = setTimeout(async () => {
      if (alive && (await shouldShow(userId, g.key)) && alive) {
        setStep(0);
        setShown({ path, guide: g });
      }
    }, 700);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [path, role, userId]);

  function finish(allOff = false) {
    const g = guide;
    setShown(null);
    if (g && userId) markSeen(userId, g.key, allOff);
  }

  if (!guide) return null;
  return <CoachMarks guide={guide} step={Math.min(step, guide.steps.length - 1)} onStep={setStep} onFinish={finish} />;
}

const PAD = 6; // room around the target
const GAP = 14; // target → bubble
const MARGIN = 16; // bubble → screen edge
const BOTTOM_BAR = 66; // AppChrome's section bar: content behind it is not visible
const MEASURE_EVERY = 300; // ms between target measurements
const MEASURE_WAIT = 3; // measurements before the centred card stands in for a missing target
const MEASURE_TRIES = 20; // then stop following the target (~6 s)

const sameRect = (a: GuideRect | null, b: GuideRect | null) =>
  a === b ||
  (!!a && !!b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);

const DIM = 'rgba(36, 18, 15, 0.58)';
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** A full-screen rectangle with a rounded hole (even-odd fill). */
function holePath(W: number, H: number, x: number, y: number, w: number, h: number, r: number) {
  return (
    `M0 0H${W}V${H}H0Z` +
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
    `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  );
}

function CoachMarks({ guide, step, onStep, onFinish }: { guide: Guide; step: number; onStep: (n: number) => void; onFinish: (allOff?: boolean) => void }) {
  const win = useWindowDimensions();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const W = size?.width ?? win.width;
  const H = size?.height ?? win.height;
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const s = guide.steps[step]!;
  const count = guide.steps.length;
  const last = step === count - 1;
  const target = s.target;

  // Where the target is: measured on each step and on resize, then again for a few seconds, because
  // the target can mount late (screen data still loading) or move (entrance animations). The bubble
  // waits up to ~1 s for the target; after that the centred card stands in until the target shows.
  const measureKey = `${guide.key}:${step}:${Math.round(W)}x${Math.round(H)}`;
  const [measured, setMeasured] = useState<{ key: string; rect: GuideRect | null } | null>(null);
  const bottomLimit = target?.startsWith('tab:') ? H : H - insets.bottom - BOTTOM_BAR;
  useEffect(() => {
    if (!target) return;
    let alive = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const r = await measureGuideTarget(target);
      if (!alive) return;
      tries += 1;
      // Only a target fully on screen gets a spotlight; anything else falls back to the centred card.
      const visible = r && r.x >= -1 && r.y >= 0 && r.x + r.width <= W + 1 && r.y + r.height <= bottomLimit + 1 && r.height < H * 0.7;
      const rect = visible ? r : null;
      if (rect || tries >= MEASURE_WAIT)
        setMeasured((prev) => (prev?.key === measureKey && sameRect(prev.rect, rect) ? prev : { key: measureKey, rect }));
      if (tries < MEASURE_TRIES) timer = setTimeout(run, MEASURE_EVERY);
    };
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [target, measureKey, W, H, bottomLimit]);

  const ready = !target || measured?.key === measureKey;
  const rect = target && measured?.key === measureKey ? measured.rect : null;
  const spot = rect ? { x: rect.x - PAD, y: rect.y - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null;
  const roomBelow = spot ? H - insets.bottom - (spot.y + spot.h + GAP) : 0;
  const roomAbove = spot ? spot.y - insets.top - GAP : 0;
  const anchored = spot && Math.max(roomBelow, roomAbove) >= 200 ? spot : null;
  const below = anchored ? roomBelow >= 260 || roomBelow >= roomAbove : false;

  const bw = Math.min(W - MARGIN * 2, 380);
  // Native RTL mirrors left/right; positions here are measured from the physical left edge.
  const swap = Platform.OS !== 'web' && I18nManager.isRTL && I18nManager.doLeftAndRightSwapInRTL;
  const fromLeft = (x: number) => (swap ? { right: x } : { left: x });
  const cx = anchored ? anchored.x + anchored.w / 2 : W / 2;
  const bx = clamp(cx - bw / 2, MARGIN, W - MARGIN - bw);
  const arrowX = clamp(cx - bx - 8, radius.lg, bw - radius.lg - 16);

  const next = () => (last ? onFinish() : onStep(step + 1));
  const fade = reduceMotion ? undefined : FadeIn.duration(220);

  const bubble = (
    <Animated.View
      key={`${guide.key}:${step}`}
      entering={fade}
      accessibilityViewIsModal
      accessibilityLiveRegion="polite"
      style={[
        styles.bubble,
        { width: bw },
        anchored ? [{ position: 'absolute' }, fromLeft(bx), below ? { top: anchored.y + anchored.h + GAP } : { bottom: H - anchored.y + GAP }] : null,
      ]}>
      {anchored ? <View style={[styles.arrow, fromLeft(arrowX), below ? { top: -8 } : { bottom: -8 }]} /> : null}
      <View style={styles.top}>
        <Text variant="eyebrow" color={colors.gold}>
          {count > 1 ? `מדריך קצר · ${step + 1} מתוך ${count}` : 'מדריך קצר'}
        </Text>
        <Pressable onPress={() => onFinish()} hitSlop={10} accessibilityRole="button">
          <Text variant="caption" color={colors.inkMuted}>
            דלג על ההדרכה
          </Text>
        </Pressable>
      </View>
      <View style={styles.body}>
        <View style={styles.icon}>
          <Feather name={s.icon} size={22} color={colors.accent} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.title}>{s.title}</Text>
          <Text variant="bodySmall" color={colors.inkSoft}>
            {s.body}
          </Text>
        </View>
      </View>
      <View style={styles.footer}>
        <View style={styles.dots}>
          {count > 1 ? guide.steps.map((_, n) => <View key={n} style={[styles.dot, n === step && styles.dotOn]} />) : null}
        </View>
        {step > 0 ? <Button variant="ghost" size="sm" label="הקודם" onPress={() => onStep(step - 1)} /> : null}
        <Button size="sm" label={last ? 'הבנתי' : 'הבא'} onPress={next} style={{ minWidth: 96 }} />
      </View>
      <Pressable onPress={() => onFinish(true)} hitSlop={8} style={{ alignSelf: 'center' }} accessibilityRole="button">
        <Text variant="caption" color={colors.inkMuted} style={{ textDecorationLine: 'underline' }}>
          לא להציג יותר הדרכות
        </Text>
      </Pressable>
    </Animated.View>
  );

  return (
    <Modal transparent visible animationType="none" onRequestClose={() => onFinish()} statusBarTranslucent>
      <Animated.View
        entering={fade}
        style={StyleSheet.absoluteFill}
        onLayout={(e: LayoutChangeEvent) => {
          const { width, height } = e.nativeEvent.layout;
          if (width !== size?.width || height !== size?.height) setSize({ width, height });
        }}>
        <Svg width={W} height={H} style={StyleSheet.absoluteFill} pointerEvents="none">
          {spot ? (
            <>
              <Path d={holePath(W, H, spot.x, spot.y, spot.w, spot.h, Math.min(14, spot.h / 2, spot.w / 2))} fill={DIM} fillRule="evenodd" />
              <Rect
                x={spot.x}
                y={spot.y}
                width={spot.w}
                height={spot.h}
                rx={Math.min(14, spot.h / 2, spot.w / 2)}
                fill="none"
                stroke={colors.gold}
                strokeWidth={2}
              />
            </>
          ) : (
            <Rect x={0} y={0} width={W} height={H} fill={DIM} />
          )}
        </Svg>
        {/* A tap anywhere outside the bubble moves on. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={next} accessibilityRole="button" accessibilityLabel={last ? 'סיום ההדרכה' : 'השלב הבא'} />
        {!ready ? null : anchored ? (
          bubble
        ) : (
          <View style={styles.center} pointerEvents="box-none">
            {bubble}
          </View>
        )}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: MARGIN },
  bubble: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.background,
    ...shadow.lg,
  },
  arrow: { position: 'absolute', width: 16, height: 16, backgroundColor: colors.background, transform: [{ rotate: '45deg' }] },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  body: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  title: { fontFamily: fonts.displayMedium, fontSize: 19, lineHeight: 26, color: colors.ink },
  footer: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dots: { flex: 1, flexDirection: 'row', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.stone },
  dotOn: { width: 20, backgroundColor: colors.accent },
});
