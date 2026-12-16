import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Anchors for the coach-mark guides (GuideHost). A screen marks an element as a target; a guide
 * step names the target id and GuideHost spotlights it. Ids are listed next to the steps in
 * lib/guides.ts. A missing or hidden target is fine: the step then shows as a centred card.
 */
export type GuideRect = { x: number; y: number; width: number; height: number };
type Measure = () => Promise<GuideRect | null>;
type ViewNode = ComponentRef<typeof View>;

const targets = new Map<string, Set<Measure>>();

function register(id: string, measure: Measure) {
  const set = targets.get(id) ?? new Set<Measure>();
  targets.set(id, set);
  set.add(measure);
  return () => {
    set.delete(measure);
    if (!set.size && targets.get(id) === set) targets.delete(id);
  };
}

const measureView = (node: ViewNode | null): Promise<GuideRect | null> =>
  new Promise((resolve) => {
    if (!node) return resolve(null);
    try {
      node.measureInWindow((x, y, width, height) => resolve(width > 0 && height > 0 ? { x, y, width, height } : null));
    } catch {
      resolve(null);
    }
  });

/** Where target `id` is on screen now (window coordinates), or null if it is not shown. */
export async function measureGuideTarget(id: string): Promise<GuideRect | null> {
  const set = targets.get(id);
  if (!set) return null;
  // The same id can be registered by a screen kept alive in the background: take a visible one.
  for (const rect of await Promise.all([...set].map((m) => m()))) if (rect) return rect;
  return null;
}

/** Marks a View as a guide target. Spread `ref` and `collapsable={false}` on the View. */
export function useGuideTarget(id: string) {
  const ref = useRef<ViewNode>(null);
  useEffect(() => register(id, () => measureView(ref.current)), [id]);
  return ref;
}

/** Wraps children in a View that a guide step can point at. */
export function GuideTarget({ id, style, children }: { id: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const ref = useGuideTarget(id);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}
