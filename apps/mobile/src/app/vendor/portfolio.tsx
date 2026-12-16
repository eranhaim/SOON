import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { MAX_GALLERY_ITEMS, MIN_GALLERY_PHOTOS } from '@soon/shared';

import { OwnerMediaViewer } from '@/components/OwnerMediaViewer';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { IconButton, SectionTitle } from '@/components/ui';
import { COVER_ASPECT } from '@/components/VendorPage';
import { GALLERY_FULL_TEXT, GALLERY_FULL_TITLE, galleryCount, useMediaTools } from '@/lib/vendor-media';
import { atEnd, colors, hairline, space } from '@/theme/tokens';

/** Cover, logo and the portfolio in one place: add, order, and open a photo for its ⋯ menu. */
export default function Portfolio() {
  const tools = useMediaTools();
  const { vendor, busy } = tools;
  const window = useWindowDimensions();
  const width = Math.min(window.width, 720) - space.lg * 2;
  const tile = (width - space.sm * 2) / 3;
  const [viewer, setViewer] = useState<number | null>(null);
  const uploading = !!busy && typeof busy === 'object' && 'total' in busy ? busy : null;

  return (
    <Screen title="תמונות וסידור" back backTo="/vendor/business">
      <View style={{ gap: space.sm }}>
        <SectionTitle>תמונת קאבר</SectionTitle>
        <Pressable
          onPress={() => void tools.chooseSingle('cover')}
          disabled={busy === 'cover'}
          style={[styles.cover, { height: width / COVER_ASPECT }]}
          accessibilityRole="button"
          accessibilityLabel={vendor.coverUrl ? 'החלפת תמונת הקאבר' : 'הוספת תמונת קאבר'}>
          {vendor.coverUrl ? <Image source={vendor.coverUrl} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          <View style={styles.overlay}>
            {busy === 'cover' ? (
              <ActivityIndicator color={colors.inverse} />
            ) : (
              <Text variant="label" color={vendor.coverUrl ? colors.inverse : colors.ink}>
                {vendor.coverUrl ? 'החלפת קאבר' : '+ הוספת תמונת קאבר'}
              </Text>
            )}
          </View>
          {vendor.coverUrl && busy !== 'cover' ? (
            <View style={styles.coverRemove}>
              <IconButton icon="trash-2" label="הסרת תמונת הקאבר" size={14} tone="dark" onPress={() => void tools.removeSingle('cover')} />
            </View>
          ) : null}
        </Pressable>
        <Text variant="caption" color={colors.inkMuted}>
          התמונה הראשונה שזוגות רואים. מומלץ צילום רוחבי באיכות גבוהה. אפשר גם לבחור תמונה מהגלריה: הקישו עליה ובחרו ״הגדרה כתמונת הקאבר״.
        </Text>
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>לוגו</SectionTitle>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Pressable
            onPress={() => void tools.chooseSingle('logo')}
            disabled={busy === 'logo'}
            style={styles.logo}
            accessibilityRole="button"
            accessibilityLabel={vendor.logoUrl ? 'החלפת הלוגו' : 'הוספת לוגו'}>
            {vendor.logoUrl ? <Image source={vendor.logoUrl} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
            {busy === 'logo' ? <ActivityIndicator color={colors.ink} /> : !vendor.logoUrl ? <Feather name="plus" size={22} color={colors.ink} /> : null}
          </Pressable>
          <Text variant="bodySmall" color={colors.inkSoft} style={{ flex: 1 }}>
            {vendor.logoUrl ? 'הקישו להחלפה' : 'לא חובה, אבל מוסיף מקצועיות'}
          </Text>
          {vendor.logoUrl && busy !== 'logo' ? (
            <IconButton icon="trash-2" label="הסרת הלוגו" size={16} onPress={() => void tools.removeSingle('logo')} />
          ) : null}
        </View>
      </View>

      <View style={{ gap: space.sm }}>
        <View style={styles.galleryHead}>
          <SectionTitle>גלריה</SectionTitle>
          <Text variant="label" color={tools.full ? colors.danger : colors.inkMuted}>
            {galleryCount(tools.count)}
          </Text>
        </View>
        {tools.count < MIN_GALLERY_PHOTOS ? (
          <Text variant="caption" color={colors.inkSoft}>
            {`נדרשות לפחות ${MIN_GALLERY_PHOTOS} תמונות לשליחה לאישור.`}
          </Text>
        ) : (
          <Text variant="caption" color={colors.inkMuted}>
            הקישו על תמונה לכיתוב, חיתוך, החלפה או מחיקה. החצים משנים את הסדר.
          </Text>
        )}
        <View style={styles.grid}>
          {vendor.media.map((m, i) => {
            const itemBusy = !!busy && typeof busy === 'object' && 'mediaId' in busy && busy.mediaId === m.id;
            return (
              <Pressable
                key={m.id}
                onPress={() => setViewer(i)}
                accessibilityRole="button"
                accessibilityLabel={m.caption ?? (m.kind === 'video' ? `סרטון ${i + 1}` : `תמונה ${i + 1}`)}
                style={[styles.tile, { width: tile, height: tile }]}>
                {m.kind === 'video' ? (
                  <View style={[StyleSheet.absoluteFill, styles.video]}>
                    <Feather name="play" size={22} color={colors.inverse} />
                  </View>
                ) : (
                  <Image source={m.url} style={StyleSheet.absoluteFill} contentFit="cover" />
                )}
                {itemBusy ? (
                  <View style={[StyleSheet.absoluteFill, styles.tileBusy]}>
                    <ActivityIndicator color={colors.inverse} />
                  </View>
                ) : null}
                {vendor.coverUrl === m.url ? (
                  <View style={styles.coverTag}>
                    <Text variant="caption" color={colors.inverse}>
                      קאבר
                    </Text>
                  </View>
                ) : null}
                <View style={styles.tileMove}>
                  {i > 0 ? <IconButton icon="chevron-right" label="הקדמה" size={14} tone="dark" onPress={() => tools.move(i, -1)} /> : <View />}
                  {i < vendor.media.length - 1 ? (
                    <IconButton icon="chevron-left" label="הזזה אחורה" size={14} tone="dark" onPress={() => tools.move(i, 1)} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
          {!tools.full ? (
            <Pressable
              onPress={() => void tools.addMedia({ videos: true })}
              disabled={!!uploading}
              accessibilityRole="button"
              style={[styles.addTile, { width: tile, height: tile }]}>
              {uploading ? (
                <>
                  <ActivityIndicator color={colors.ink} />
                  <Text variant="caption">{`${uploading.done + 1} / ${uploading.total}`}</Text>
                </>
              ) : (
                <>
                  <Feather name="plus" size={22} color={colors.ink} />
                  <Text variant="caption">הוספת תמונות</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </View>
        {tools.full ? (
          <View style={styles.full}>
            <Text variant="label">{GALLERY_FULL_TITLE}</Text>
            <Text variant="caption" color={colors.inkSoft}>
              {GALLERY_FULL_TEXT}
            </Text>
          </View>
        ) : tools.remaining <= 10 ? (
          <Text variant="caption" color={colors.inkMuted}>
            {`נשארו ${tools.remaining} מקומות מתוך ${MAX_GALLERY_ITEMS}.`}
          </Text>
        ) : null}
      </View>

      {tools.cropper}
      <OwnerMediaViewer index={viewer} onIndex={setViewer} tools={tools} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  cover: { width: '100%', backgroundColor: colors.stone, overflow: 'hidden' },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.12)' },
  coverRemove: { position: 'absolute', top: 8, ...atEnd(8) },
  logo: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.offWhite,
    borderWidth: hairline,
    borderColor: colors.line,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  galleryHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: { overflow: 'hidden', backgroundColor: colors.stone },
  video: { backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center' },
  tileBusy: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  coverTag: { position: 'absolute', top: 6, ...atEnd(6), backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  tileMove: { position: 'absolute', bottom: 6, left: 6, right: 6, flexDirection: 'row', justifyContent: 'space-between' },
  addTile: {
    borderWidth: hairline,
    borderStyle: 'dashed',
    borderColor: colors.stoneDeep,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    backgroundColor: colors.offWhite,
  },
  full: { gap: 2, padding: space.md, backgroundColor: colors.goldSoft, borderRadius: 16 },
});
