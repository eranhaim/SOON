import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { OwnerMediaViewer } from '@/components/OwnerMediaViewer';
import { Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { Text } from '@/components/Text';
import { VendorPage, type FillSection } from '@/components/VendorPage';
import { IconButton, ListRow, type IconName } from '@/components/ui';
import { shareVendorLink } from '@/lib/links';
import { galleryCount, useMediaTools, type MediaBusy, type SingleKind } from '@/lib/vendor-media';
import { atStart, colors, space } from '@/theme/tokens';

const FILL: Record<FillSection, Href> = {
  about: '/vendor/profile',
  packages: '/vendor/packages',
  faq: '/vendor/faq',
};

const MORE: { icon: IconName; label: string; hint: string; href: Href }[] = [
  { icon: 'package', label: 'חבילות ומחירים', hint: 'מה כל חבילה כוללת ובכמה', href: '/vendor/packages' },
  { icon: 'help-circle', label: 'שאלות נפוצות', hint: 'תשובות לשאלות שזוגות שואלים תמיד', href: '/vendor/faq' },
  { icon: 'grid', label: 'סידור התמונות', hint: 'סדר, לוגו וקאבר במסך אחד', href: '/vendor/portfolio' },
  { icon: 'calendar', label: 'יומן וזמינות', hint: 'תאריכים תפוסים ופנויים', href: '/vendor/calendar' },
];

function busyText(busy: MediaBusy) {
  if (busy === 'cover') return 'מעלים את תמונת הקאבר…';
  if (busy === 'logo') return 'מעלים את הלוגו…';
  if (busy && 'total' in busy) return `מעלים ${busy.done + 1} מתוך ${busy.total}…`;
  return null;
}

/**
 * The vendor's business page exactly as couples see it (Instagram-style), with no edit buttons:
 * tap the cover or the logo to change it, tap a photo for its ⋯ menu, "+" adds photos and videos,
 * and "עריכת פרופיל" opens the one form for the details. Packages, FAQ and more are under "עוד".
 */
export default function Storefront() {
  const tools = useMediaTools();
  const { vendor } = tools;
  const [viewer, setViewer] = useState<number | null>(null);
  const [single, setSingle] = useState<SingleKind | null>(null);
  const [more, setMore] = useState(false);
  const status = busyText(tools.busy);

  // With nothing there yet, a tap goes straight to the library; otherwise ask what to do.
  const openSingle = (kind: SingleKind) => {
    const has = kind === 'cover' ? vendor.coverUrl : vendor.logoUrl;
    if (has) setSingle(kind);
    else void tools.chooseSingle(kind);
  };

  const go = (href: Href) => {
    setMore(false);
    router.push(href);
  };

  return (
    <Screen contentStyle={{ padding: 0, gap: 0 }}>
      <View style={styles.banner}>
        <Text variant="caption" color={colors.inverse} align="center">
          {status ?? 'כך זוגות רואים את העמוד שלכם · הקישו על תמונה כדי לערוך אותה'}
        </Text>
      </View>
      <View>
        <VendorPage
          vendor={vendor}
          owner={{
            onCover: () => openSingle('cover'),
            onLogo: () => openSingle('logo'),
            onMedia: setViewer,
            onAddMedia: () => void tools.addMedia({ videos: true }),
            mediaStatus: tools.busy && typeof tools.busy === 'object' && 'total' in tools.busy ? status : null,
            mediaCount: galleryCount(tools.count),
            onFill: (section) => router.push(FILL[section]),
            actions: (
              <View style={styles.actions}>
                <Button
                  size="sm"
                  variant="outline"
                  icon="edit-2"
                  label="עריכת פרופיל"
                  style={{ flex: 1 }}
                  onPress={() => router.push('/vendor/profile')}
                />
                <Button size="sm" variant="soft" icon="share-2" label="שיתוף" style={{ flex: 1 }} onPress={() => void shareVendorLink(vendor)} />
                <IconButton icon="more-horizontal" label="עוד" onPress={() => setMore(true)} />
              </View>
            ),
          }}
        />
        <View style={[styles.back, atStart(space.md)]}>
          <IconButton
            icon="chevron-right"
            label="חזרה"
            size={20}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/vendor/business'))}
          />
        </View>
      </View>

      {tools.cropper}
      <OwnerMediaViewer index={viewer} onIndex={setViewer} tools={tools} />

      <Sheet
        visible={single != null}
        onClose={() => setSingle(null)}
        eyebrow="עמוד העסק"
        title={single === 'logo' ? 'הלוגו' : 'תמונת הקאבר'}>
        <View style={{ gap: space.xs }}>
          <ListRow
            icon="image"
            label={single === 'logo' ? 'החלפת הלוגו' : 'החלפת תמונת הקאבר'}
            hint="בחירה מהמכשיר, ואז מיקום וחיתוך"
            onPress={() => {
              const kind = single!;
              setSingle(null);
              void tools.chooseSingle(kind);
            }}
          />
          <ListRow
            icon="trash-2"
            label={single === 'logo' ? 'הסרת הלוגו' : 'הסרת תמונת הקאבר'}
            onPress={() => {
              const kind = single!;
              setSingle(null);
              void tools.removeSingle(kind);
            }}
          />
          {single === 'cover' && vendor.media.some((m) => m.kind === 'image') ? (
            <Text variant="caption" color={colors.inkMuted} style={{ paddingTop: space.sm }}>
              רוצים תמונה מתיק העבודות? הקישו עליה בעמוד, ובתפריט ⋯ בחרו ״הגדרה כתמונת הקאבר״.
            </Text>
          ) : null}
        </View>
      </Sheet>

      <Sheet visible={more} onClose={() => setMore(false)} eyebrow="עמוד העסק" title="עוד בעמוד">
        <View style={{ gap: space.xs }}>
          {MORE.map((m) => (
            <ListRow key={m.label} icon={m.icon} label={m.label} hint={m.hint} onPress={() => go(m.href)} />
          ))}
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: colors.accent, paddingVertical: space.sm, paddingHorizontal: space.md },
  back: { position: 'absolute', top: space.md },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
