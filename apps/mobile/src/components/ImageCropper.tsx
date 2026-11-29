/**
 * Full-screen crop step for one photo. The photo always covers a frame of the shape it is shown in;
 * the user drags it (touch or mouse) and zooms it (pinch, mouse wheel or buttons), then saves.
 * Reports the kept part in the photo's own pixels.
 */
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Modal, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import type { CropRect, PickedImage } from '@/lib/upload';
import { colors, space } from '@/theme/tokens';

import { Button } from './Button';
import { Text } from './Text';
import { IconButton } from './ui';

const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const FRAME_MARGIN = space.lg;
/** About one page column on desktop. */
const MAX_FRAME_WIDTH = 720;
/**
 * The photo is laid out at this multiple of its zoom-1 size and scaled down, so it stays sharp
 * when zoomed in (native images decode at their layout size).
 */
const PREVIEW_SCALE = 2;
const TIMING = { duration: 180 };
const MASK = 'rgba(36, 18, 15, 0.62)';

type Size = { width: number; height: number };

/** True when the photo's shape differs from the frame's by more than 1%. Unknown sizes skip the crop. */
export function needsCrop(image: PickedImage, aspect: number): boolean {
  if (!image.width || !image.height) return false;
  return Math.abs(image.width / image.height / aspect - 1) > 0.01;
}

function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.min(max, Math.max(min, value));
}

/** Limits the photo's offset from the frame center so the photo (size × zoom) still covers the frame. */
function clampOffset(offset: number, size: number, frame: number, zoom: number) {
  'worklet';
  const room = Math.max(0, (size * zoom - frame) / 2);
  return clamp(offset, -room, room);
}

/** The offset that keeps the point `focus` (measured from the frame center) in place while zooming. */
function zoomOffset(offset: number, focus: number, from: number, to: number) {
  'worklet';
  return focus - ((focus - offset) * to) / from;
}

/** The largest frame that fits the stage, and the photo's size at zoom 1 (just covering the frame). */
function measure(stage: Size, image: Size, aspect: number) {
  const frameWidth = Math.max(0, Math.min(stage.width - FRAME_MARGIN * 2, (stage.height - FRAME_MARGIN * 2) * aspect, MAX_FRAME_WIDTH));
  const frameHeight = frameWidth / aspect;
  const fit = Math.max(frameWidth / image.width, frameHeight / image.height);
  return { frameWidth, frameHeight, fit, photoWidth: image.width * fit, photoHeight: image.height * fit };
}

/** The frame's outline, centered in the stage: a rectangle, or an ellipse (a circle when square). */
function framePath(stage: Size, width: number, height: number, round: boolean) {
  const left = (stage.width - width) / 2;
  const top = (stage.height - height) / 2;
  if (!round) return `M${left} ${top}h${width}v${height}h${-width}Z`;
  const rx = width / 2;
  const ry = height / 2;
  return `M${left} ${top + ry}a${rx} ${ry} 0 1 0 ${width} 0a${rx} ${ry} 0 1 0 ${-width} 0Z`;
}

type Props = {
  image: PickedImage;
  /** Frame width / height. */
  aspect: number;
  /** Round frame (profile photo). */
  round?: boolean;
  title: string;
  onCancel: () => void;
  onConfirm: (crop: CropRect) => void;
};

export function ImageCropper({ image, aspect, round = false, title, onCancel, onConfirm }: Props) {
  const insets = useSafeAreaInsets();
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const stageRef = useRef<ComponentRef<typeof View>>(null);
  const zoom = useSharedValue(1);
  // Offset of the photo's center from the frame's center, in screen points.
  const x = useSharedValue(0);
  const y = useSharedValue(0);

  const { frameWidth, frameHeight, fit, photoWidth, photoHeight } = measure(stage, image, aspect);
  const ready = frameWidth > 0;
  const centerX = stage.width / 2;
  const centerY = stage.height / 2;

  const pan = usePanGesture({
    activeCursor: 'grabbing',
    onUpdate: (e) => {
      x.set(clampOffset(x.get() + e.changeX, photoWidth, frameWidth, zoom.get()));
      y.set(clampOffset(y.get() + e.changeY, photoHeight, frameHeight, zoom.get()));
    },
  });
  const pinch = usePinchGesture({
    onUpdate: (e) => {
      const from = zoom.get();
      const to = clamp(from * e.scaleChange, 1, MAX_ZOOM);
      zoom.set(to);
      x.set(clampOffset(zoomOffset(x.get(), e.focalX - centerX, from, to), photoWidth, frameWidth, to));
      y.set(clampOffset(zoomOffset(y.get(), e.focalY - centerY, from, to), photoHeight, frameHeight, to));
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);

  const photoStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: zoom.get() / PREVIEW_SCALE }],
  }));

  /** Zooms by `factor` around a point given from the frame center (buttons: the center itself). */
  function zoomBy(factor: number, focusX = 0, focusY = 0, animate = true) {
    const from = zoom.get();
    const to = clamp(from * factor, 1, MAX_ZOOM);
    const toX = clampOffset(zoomOffset(x.get(), focusX, from, to), photoWidth, frameWidth, to);
    const toY = clampOffset(zoomOffset(y.get(), focusY, from, to), photoHeight, frameHeight, to);
    const move = (value: number) => (animate ? withTiming(value, TIMING) : value);
    zoom.set(move(to));
    x.set(move(toX));
    y.set(move(toY));
  }

  function reset() {
    zoom.set(withTiming(1, TIMING));
    x.set(withTiming(0, TIMING));
    y.set(withTiming(0, TIMING));
  }

  // Web: the mouse wheel (and a trackpad pinch) zooms at the pointer instead of scrolling the page.
  useEffect(() => {
    if (Platform.OS !== 'web' || !stageRef.current) return;
    // On web a View ref is its DOM element.
    const element = stageRef.current as unknown as HTMLElement;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = element.getBoundingClientRect();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
      zoomBy(Math.exp(-delta / 300), e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2, false);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  });

  function onStageLayout(e: LayoutChangeEvent) {
    const { width, height } = e.nativeEvent.layout;
    if (width === stage.width && height === stage.height) return;
    // Keep the same part of the photo in the frame when the stage is resized (browser window, rotation).
    const next = measure({ width, height }, image, aspect);
    if (ready && next.frameWidth > 0) {
      const k = next.frameWidth / frameWidth;
      x.set(x.get() * k);
      y.set(y.get() * k);
    }
    setStage({ width, height });
  }

  function save() {
    const z = zoom.get();
    const scale = fit * z; // screen points per photo pixel
    const width = clamp(Math.round(frameWidth / scale), 1, image.width);
    const height = clamp(Math.round(frameHeight / scale), 1, image.height);
    // From the photo's top-left corner to the frame's, in photo pixels.
    const left = ((photoWidth * z) / 2 - x.get() - frameWidth / 2) / scale;
    const top = ((photoHeight * z) / 2 - y.get() - frameHeight / 2) / scale;
    onConfirm({
      originX: clamp(Math.round(left), 0, image.width - width),
      originY: clamp(Math.round(top), 0, image.height - height),
      width,
      height,
    });
  }

  const frame = framePath(stage, frameWidth, frameHeight, round);

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
      {/* Gestures inside a native Modal need their own root view. */}
      <GestureHandlerRootView style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.head}>
          <Text variant="h2" align="center">
            {title}
          </Text>
          <Text variant="bodySmall" color={colors.inkSoft} align="center">
            גררו את התמונה כדי לבחור מה יופיע במסגרת. להגדלה: צביטה או הכפתורים.
          </Text>
        </View>

        <GestureDetector gesture={gesture}>
          <View
            ref={stageRef}
            onLayout={onStageLayout}
            style={styles.stage}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel="התמונה בתוך המסגרת"
            accessibilityHint="גררו כדי להזיז את התמונה"
            accessibilityActions={[
              { name: 'increment', label: 'הגדלה' },
              { name: 'decrement', label: 'הקטנה' },
            ]}
            onAccessibilityAction={(e) => zoomBy(e.nativeEvent.actionName === 'increment' ? ZOOM_STEP : 1 / ZOOM_STEP)}>
            {ready ? (
              <>
                <Animated.View
                  style={[
                    {
                      position: 'absolute',
                      left: (stage.width - photoWidth * PREVIEW_SCALE) / 2,
                      top: (stage.height - photoHeight * PREVIEW_SCALE) / 2,
                      width: photoWidth * PREVIEW_SCALE,
                      height: photoHeight * PREVIEW_SCALE,
                    },
                    photoStyle,
                  ]}>
                  <Image source={{ uri: image.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
                </Animated.View>
                {/* The mask also covers the photo, so on web a mouse drag never starts the browser's own image drag. */}
                <Svg width={stage.width} height={stage.height} style={StyleSheet.absoluteFill}>
                  <Path d={`M0 0H${stage.width}V${stage.height}H0Z${frame}`} fill={MASK} fillRule="evenodd" />
                  <Path d={frame} fill="none" stroke="rgba(255, 255, 255, 0.9)" strokeWidth={1.5} />
                </Svg>
              </>
            ) : null}
          </View>
        </GestureDetector>

        <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
          <View style={styles.zoomRow}>
            <IconButton icon="zoom-out" label="הקטנה" onPress={() => zoomBy(1 / ZOOM_STEP)} />
            <IconButton icon="rotate-ccw" label="איפוס המיקום" onPress={reset} />
            <IconButton icon="zoom-in" label="הגדלה" onPress={() => zoomBy(ZOOM_STEP)} />
          </View>
          <View style={styles.actions}>
            <Button variant="outline" label="ביטול" onPress={onCancel} style={{ flex: 1 }} />
            <Button label="שמירה" onPress={save} disabled={!ready} style={{ flex: 1.4 }} />
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  head: { width: '100%', maxWidth: 560, alignSelf: 'center', gap: 4, paddingHorizontal: space.lg, paddingVertical: space.md },
  stage: { flex: 1, overflow: 'hidden', backgroundColor: colors.night, userSelect: 'none' },
  foot: { width: '100%', maxWidth: 560, alignSelf: 'center', gap: space.md, paddingHorizontal: space.lg, paddingTop: space.md },
  zoomRow: { flexDirection: 'row', justifyContent: 'center', gap: space.md },
  actions: { flexDirection: 'row', gap: space.sm },
});
