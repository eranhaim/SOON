/**
 * The vendor's own photo viewer (Instagram-style): full-screen photo or video with a ⋯ menu —
 * caption, crop, replace, set as cover, move to first, delete. All panels stay inside this one
 * modal (no dialogs on top of it); crop and replace close it first, then open their own screens.
 */
import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { errorMessage } from '@/lib/api';
import { PHOTO_SHAPES, type MediaTools } from '@/lib/vendor-media';
import { atEnd, atStart, colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { Text } from './Text';
import { TextField } from './TextField';
import { IconButton, type IconName } from './ui';
import { VideoViewer } from './VendorPage';

type Panel = null | 'menu' | 'caption' | 'crop' | 'delete';
type MenuItem = { icon: IconName; label: string; onPress: () => void; danger?: boolean };

export function OwnerMediaViewer({ index, onIndex, tools }: { index: number | null; onIndex: (i: number | null) => void; tools: MediaTools }) {
  const insets = useSafeAreaInsets();
  const media = tools.vendor.media;
  const item = index != null ? media[index] : undefined;
  // The open panel belongs to one item: swiping to another item closes it.
  const [panelState, setPanelState] = useState<{ id: string; panel: Panel }>();
  const panel = panelState && item && panelState.id === item.id ? panelState.panel : null;
  const setPanel = (next: Panel) => setPanelState(item && next ? { id: item.id, panel: next } : undefined);
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  // The item is gone (deleted): show its neighbour, or close when none are left.
  useEffect(() => {
    if (index != null && !item) onIndex(media.length ? Math.min(index, media.length - 1) : null);
  }, [index, item, media.length, onIndex]);

  if (index == null || !item) return null;

  const busy = !!tools.busy && typeof tools.busy === 'object' && 'mediaId' in tools.busy && tools.busy.mediaId === item.id;
  const isCover = tools.vendor.coverUrl === item.url;
  const isVideo = item.kind === 'video';
  const close = () => {
    setPanel(null);
    onIndex(null);
  };

  async function saveCaption() {
    if (!item) return;
    setSaving(true);
    setError(undefined);
    try {
      await tools.saveCaption(item.id, caption);
      setPanel(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const menu: MenuItem[] = [
    {
      icon: 'type',
      label: item.caption ? 'עריכת הכיתוב' : 'הוספת כיתוב',
      onPress: () => {
        setCaption(item.caption ?? '');
        setError(undefined);
        setPanel('caption');
      },
    },
  ];
  if (!isVideo) {
    menu.push(
      { icon: 'crop', label: 'חיתוך', onPress: () => setPanel('crop') },
      {
        icon: 'refresh-cw',
        label: 'החלפה בתמונה אחרת',
        onPress: () => {
          close();
          void tools.replace(item);
        },
      },
    );
    if (!isCover) {
      menu.push({
        icon: 'image',
        label: 'הגדרה כתמונת הקאבר',
        onPress: () => {
          setPanel(null);
          void tools.setCover(item);
        },
      });
    }
  }
  if (index > 0) {
    menu.push({
      icon: 'arrow-up',
      label: 'העברה למקום הראשון',
      onPress: async () => {
        setPanel(null);
        await tools.moveToFirst(item.id);
        onIndex(0);
      },
    });
  }
  menu.push({ icon: 'trash-2', label: isVideo ? 'מחיקת הסרטון' : 'מחיקת התמונה', danger: true, onPress: () => setPanel('delete') });

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => (panel ? setPanel(null) : close())}>
      <View style={styles.backdrop}>
        <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
          <IconButton icon="x" label="סגירה" tone="dark" onPress={close} />
          <Text variant="label" color={colors.inverse} style={{ flex: 1 }} align="center">
            {`${index + 1} / ${media.length}`}
          </Text>
          <IconButton icon="more-horizontal" label="אפשרויות" tone="dark" onPress={() => setPanel(panel === 'menu' ? null : 'menu')} />
        </View>

        <Pressable style={styles.stage} onPress={() => setPanel(null)} accessibilityLabel={item.caption ?? undefined}>
          {isVideo ? (
            <VideoViewer key={item.id} url={item.url} />
          ) : (
            <Image source={item.url} style={styles.full} contentFit="contain" transition={150} />
          )}
          {busy ? (
            <View style={styles.busy}>
              <ActivityIndicator color={colors.inverse} />
            </View>
          ) : null}
          {index > 0 ? (
            <View style={[styles.nav, atStart(space.sm)]}>
              <IconButton icon="chevron-right" label="הקודם" tone="dark" onPress={() => onIndex(index - 1)} />
            </View>
          ) : null}
          {index < media.length - 1 ? (
            <View style={[styles.nav, atEnd(space.sm)]}>
              <IconButton icon="chevron-left" label="הבא" tone="dark" onPress={() => onIndex(index + 1)} />
            </View>
          ) : null}
        </Pressable>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + space.md }]}>
          {panel === null ? (
            <View style={{ gap: 4 }}>
              {isCover ? (
                <Text variant="caption" color={colors.goldLight} align="center">
                  זו תמונת הקאבר של העמוד
                </Text>
              ) : null}
              {item.caption ? (
                <Text variant="bodySmall" color={colors.inverse} align="center">
                  {item.caption}
                </Text>
              ) : null}
            </View>
          ) : null}

          {panel === 'menu' ? (
            <View style={styles.sheet}>
              {menu.map((m) => (
                <Pressable
                  key={m.label}
                  accessibilityRole="button"
                  onPress={m.onPress}
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.offWhite }]}>
                  <Feather name={m.icon} size={18} color={m.danger ? colors.danger : colors.ink} />
                  <Text variant="body" color={m.danger ? colors.danger : colors.ink} style={{ fontFamily: fonts.bodyMedium }}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {panel === 'caption' ? (
            <View style={[styles.sheet, styles.pad]}>
              <TextField
                label="כיתוב"
                value={caption}
                onChangeText={setCaption}
                placeholder="למשל: חתונה בגן אירועים בגליל, קיץ 2026"
                maxLength={300}
                multiline
                autoFocus
                error={error}
              />
              <View style={styles.buttons}>
                <Button variant="ghost" label="ביטול" onPress={() => setPanel(null)} style={{ flex: 1 }} />
                <Button label="שמירה" loading={saving} onPress={saveCaption} style={{ flex: 2 }} />
              </View>
            </View>
          ) : null}

          {panel === 'crop' ? (
            <View style={[styles.sheet, styles.pad]}>
              <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
                לאיזו צורה לחתוך?
              </Text>
              <View style={styles.buttons}>
                {PHOTO_SHAPES.map((s) => (
                  <Button
                    key={s.key}
                    variant="soft"
                    size="sm"
                    label={s.label}
                    style={{ flex: 1 }}
                    onPress={() => {
                      close();
                      void tools.cropPhoto(item, s.aspect);
                    }}
                  />
                ))}
              </View>
              <Text variant="caption" color={colors.inkMuted}>
                נשמר רק החלק שתבחרו. בגלריה התמונות מוצגות בריבועים.
              </Text>
            </View>
          ) : null}

          {panel === 'delete' ? (
            <View style={[styles.sheet, styles.pad]}>
              <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
                {isVideo ? 'למחוק את הסרטון מתיק העבודות?' : 'למחוק את התמונה מתיק העבודות?'}
              </Text>
              <View style={styles.buttons}>
                <Button variant="ghost" label="ביטול" onPress={() => setPanel(null)} style={{ flex: 1 }} />
                <Button
                  label="מחיקה"
                  icon="trash-2"
                  loading={busy}
                  style={{ flex: 2, backgroundColor: colors.danger }}
                  onPress={async () => {
                    if (await tools.remove(item, false)) setPanel(null);
                  }}
                />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)' },
  top: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm },
  stage: { flex: 1, justifyContent: 'center' },
  full: { width: '100%', height: '100%' },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  nav: { position: 'absolute', top: '50%', marginTop: -20 },
  bottom: { paddingHorizontal: space.md, paddingTop: space.sm, width: '100%', maxWidth: 560, alignSelf: 'center' },
  sheet: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  pad: { padding: space.md, gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: 14 },
  buttons: { flexDirection: 'row', gap: space.sm },
});
