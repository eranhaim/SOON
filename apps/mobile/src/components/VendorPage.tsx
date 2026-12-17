/**
 * The vendor's page (spec §5). One component serves couples viewing a vendor, admin review, and —
 * with `owner` — the vendor's own page, Instagram-style: it looks exactly like the couples' view,
 * without edit buttons; the cover, the logo and each photo open the owner's tools, and empty
 * sections show what to add.
 */
import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState, type ReactNode } from 'react';
import { Linking, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  formatAgorot,
  formatPriceOrAsk,
  formatRegions,
  REVIEW_CONTEXT_LABELS,
  type ReviewDTO,
  type VendorMediaDTO,
  type VendorPublicDTO,
} from '@soon/shared';

import { formatDate } from '@/lib/dates';
import { keys, useApiQuery } from '@/lib/query';
import { atEnd, colors, fonts, hairline, radius, space } from '@/theme/tokens';
import { reviewsText } from '@/lib/plural';

import { Button } from './Button';
import type { ReportTarget } from './ReportSheet';
import { Text } from './Text';
import { Divider, type IconName } from './ui';

/** Width / height of the cover hero. The vendor crops a new cover to this shape. */
export const COVER_ASPECT = 1 / 0.62;

export type VendorAction = 'save' | 'message' | 'availability' | 'quote';
/** Empty sections the owner can fill from the page. */
export type FillSection = 'about' | 'packages' | 'faq';

/** The vendor's own page. */
export type OwnerControls = {
  /** Tap on the cover. */
  onCover: () => void;
  /** Tap on the logo. */
  onLogo: () => void;
  /** Tap on a portfolio item (the owner's viewer, with the ⋯ menu). */
  onMedia: (index: number) => void;
  /** The "+" tile in the portfolio. */
  onAddMedia: () => void;
  /** Upload progress shown on the "+" tile. */
  mediaStatus?: string | null;
  /** "37/120" next to the portfolio title. */
  mediaCount: string;
  /** An empty section's "add" row. */
  onFill: (section: FillSection) => void;
  /** Under the name, before the couples' action bar ("עריכת פרופיל", "שיתוף"). */
  actions?: ReactNode;
};

type Props = {
  vendor: VendorPublicDTO;
  /** Wires the fixed action bar (spec §5). Without it the bar renders inert (previews, admin). */
  onAction?: (action: VendorAction) => void;
  saved?: boolean;
  /** The vendor's own page. */
  owner?: OwnerControls;
  /** Extra sections at the end. */
  footer?: ReactNode;
  /** Couple mode: book a match call. */
  onMatchCall?: () => void;
  /** Couple mode: write / edit their review. */
  onWriteReview?: () => void;
  /** Signed-in viewers: report a review or the business (App Store guideline 1.2). */
  onReport?: (target: ReportTarget) => void;
};

export function VendorPage({ vendor, onAction, saved, owner, footer, onMatchCall, onWriteReview, onReport }: Props) {
  const window = useWindowDimensions();
  // Measure the real container width (the page can sit in a narrow column, e.g. admin review).
  const [measured, setMeasured] = useState<number | null>(null);
  const pageWidth = measured ?? Math.min(window.width, 720);
  const priceRange = formatPriceOrAsk(vendor.priceFromAgorot, vendor.priceToAgorot);
  const reviews = useApiQuery<ReviewDTO[]>(keys.reviews(vendor.slug), `/api/vendors/${encodeURIComponent(vendor.slug)}/reviews`);

  const logo = (
    <View style={[styles.logo, owner && { marginTop: 0 }]}>
      {vendor.logoUrl ? (
        <Image source={vendor.logoUrl} style={styles.logoImg} contentFit="cover" />
      ) : (
        <Text variant="h2" color={colors.inkSoft}>
          {vendor.businessName.slice(0, 1)}
        </Text>
      )}
    </View>
  );

  return (
    <View style={{ width: '100%' }} onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}>
      {/* Hero */}
      <Pressable
        disabled={!owner}
        onPress={owner?.onCover}
        accessibilityRole={owner ? 'button' : undefined}
        accessibilityLabel={owner ? 'תמונת הקאבר' : undefined}
        style={[styles.hero, { height: Math.round(pageWidth / COVER_ASPECT) }]}>
        {vendor.coverUrl ? (
          <Image source={vendor.coverUrl} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.heroEmpty]}>
            <Feather name="image" size={28} color={colors.stoneDeep} />
            {owner ? (
              <Text variant="caption" color={colors.inkSoft}>
                הקישו להוספת תמונת קאבר
              </Text>
            ) : null}
          </View>
        )}
        {owner && vendor.coverUrl ? (
          <View style={[styles.camera, styles.heroCamera, atEnd(space.md)]}>
            <Feather name="camera" size={14} color={colors.ink} />
          </View>
        ) : null}
      </Pressable>

      <View style={styles.body}>
        <View style={styles.identity}>
          {owner ? (
            <Pressable onPress={owner.onLogo} accessibilityRole="button" accessibilityLabel="הלוגו" style={styles.logoWrap}>
              {logo}
              <View style={[styles.camera, styles.logoCamera]}>
                <Feather name={vendor.logoUrl ? 'camera' : 'plus'} size={12} color={colors.ink} />
              </View>
            </Pressable>
          ) : (
            logo
          )}
          <View style={{ flex: 1, gap: 4, paddingTop: space.lg }}>
            <Text variant="eyebrow" color={colors.inkMuted}>
              {vendor.categoryLabel}
            </Text>
            <Text variant="h1">{vendor.businessName}</Text>
          </View>
        </View>

        <View style={styles.metaRow}>
          {vendor.regions.length ? <Meta icon="map-pin" text={formatRegions(vendor.regions)} /> : null}
          {priceRange ? <Meta icon="tag" text={priceRange} /> : null}
          <Meta
            icon="star"
            text={vendor.ratingAvg != null ? `${vendor.ratingAvg.toFixed(1)} · ${reviewsText(vendor.reviewCount)}` : 'אין עדיין ביקורות'}
          />
        </View>

        {owner?.actions}

        {/* Fixed actions (spec §5). */}
        <View style={styles.actions}>
          <Action icon="heart" label={saved ? 'נשמר' : 'שמירה'} active={saved} onPress={onAction && (() => onAction('save'))} />
          <Action icon="message-circle" label="הודעה" onPress={onAction && (() => onAction('message'))} />
          <Action icon="calendar" label="בדיקת זמינות" onPress={onAction && (() => onAction('availability'))} />
          <Action icon="file-text" label="הצעת מחיר" onPress={onAction && (() => onAction('quote'))} />
        </View>
        {onMatchCall ? (
          <Button variant="soft" icon="phone-call" label="קביעת שיחת התאמה" onPress={onMatchCall} style={{ marginTop: -space.sm }} />
        ) : null}

        {/* Portfolio first: it sells. */}
        {vendor.media.length || owner ? (
          <Section title="תיק עבודות" meta={owner?.mediaCount}>
            <Gallery
              media={vendor.media}
              width={pageWidth - space.lg * 2}
              onAdd={owner?.onAddMedia}
              status={owner?.mediaStatus}
              onOpen={owner?.onMedia}
            />
          </Section>
        ) : null}

        {vendor.about || owner ? (
          <Section title="אודות">
            {vendor.about ? (
              <Text variant="body" color={colors.inkSoft}>
                {vendor.about}
              </Text>
            ) : (
              <Placeholder text="ספרו לזוגות מי אתם ומה מייחד אתכם" onPress={() => owner?.onFill('about')} />
            )}
          </Section>
        ) : null}

        {vendor.packages.length || owner ? (
          <Section title="חבילות ומחירים">
            {vendor.packages.length ? (
              vendor.packages.map((p) => (
                <View key={p.id} style={styles.pkg}>
                  <View style={styles.pkgHead}>
                    <Text variant="h2" style={{ flex: 1 }}>
                      {p.name}
                    </Text>
                    {p.priceAgorot != null ? <Text style={styles.price}>{formatAgorot(p.priceAgorot)}</Text> : null}
                  </View>
                  {p.description ? (
                    <Text variant="bodySmall" color={colors.inkSoft}>
                      {p.description}
                    </Text>
                  ) : null}
                  {p.includes.length ? (
                    <View style={{ gap: 6 }}>
                      {p.includes.map((line, i) => (
                        <View key={i} style={styles.includeRow}>
                          <Feather name="check" size={14} color={colors.ink} />
                          <Text variant="bodySmall" style={{ flex: 1 }}>
                            {line}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              ))
            ) : (
              <Placeholder text="הוסיפו חבילה עם מחיר ומה היא כוללת" onPress={() => owner?.onFill('packages')} />
            )}
          </Section>
        ) : null}

        {reviews.data?.length || owner || onWriteReview ? (
          <Section title="ביקורות והמלצות" meta={vendor.reviewCount ? reviewsText(vendor.reviewCount) : undefined}>
            {reviews.data?.length ? (
              reviews.data.slice(0, owner ? 3 : 6).map((r, i) => (
                <View key={r.id} style={{ gap: 6 }}>
                  {i > 0 ? <Divider /> : null}
                  <View style={[styles.reviewHead, i > 0 && { marginTop: space.md }]}>
                    <Text variant="body" style={{ fontFamily: fonts.bodyMedium, flex: 1 }}>
                      {r.author}
                    </Text>
                    <Text variant="caption">{'★'.repeat(r.rating) + '☆'.repeat(5 - r.rating)}</Text>
                  </View>
                  <Text variant="bodySmall" color={colors.inkSoft}>
                    {r.body}
                  </Text>
                  <View style={styles.reviewFoot}>
                    <Text variant="caption" color={colors.inkMuted} style={{ flex: 1 }}>
                      {[REVIEW_CONTEXT_LABELS[r.context], formatDate(r.createdAt)].join(' · ')}
                    </Text>
                    {onReport ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`דיווח על הביקורת של ${r.author}`}
                        hitSlop={8}
                        onPress={() => onReport({ kind: 'review', id: r.id })}>
                        <Text variant="caption" color={colors.inkMuted} style={styles.reportLink}>
                          דיווח
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {r.vendorReply ? (
                    <View style={styles.reply}>
                      <Text variant="caption" color={colors.gold} style={{ fontFamily: fonts.bodyMedium }}>
                        {`תגובת ${vendor.businessName}`}
                      </Text>
                      <Text variant="bodySmall" color={colors.inkSoft}>
                        {r.vendorReply}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ))
            ) : (
              <Text variant="bodySmall" color={colors.inkMuted}>
                {onWriteReview
                  ? 'עוד אין ביקורות. הייתם איתם בקשר? היו הראשונים לכתוב.'
                  : 'ביקורות מופיעות כאן אחרי שזוגות שהיו איתכם בקשר כותבים אותן.'}
              </Text>
            )}
            {onWriteReview ? <Button variant="outline" icon="star" label="כתיבת ביקורת" onPress={onWriteReview} /> : null}
          </Section>
        ) : null}

        {vendor.faqs.length || owner ? (
          <Section title="שאלות נפוצות">
            {vendor.faqs.length ? (
              vendor.faqs.map((f, i) => (
                <View key={f.id} style={{ gap: 4 }}>
                  {i > 0 ? <Divider /> : null}
                  <Text variant="body" style={{ fontFamily: fonts.bodyMedium, marginTop: i > 0 ? space.md : 0 }}>
                    {f.question}
                  </Text>
                  <Text variant="bodySmall" color={colors.inkSoft}>
                    {f.answer}
                  </Text>
                </View>
              ))
            ) : (
              <Placeholder text="הוסיפו תשובות לשאלות שזוגות שואלים תמיד" onPress={() => owner?.onFill('faq')} />
            )}
          </Section>
        ) : null}

        {vendor.cancellationPolicy ? (
          <Section title="מדיניות ביטול">
            <Text variant="bodySmall" color={colors.inkSoft}>
              {vendor.cancellationPolicy}
            </Text>
          </Section>
        ) : null}

        {vendor.instagramUrl || vendor.websiteUrl ? (
          <View style={[styles.section, styles.links]}>
            {vendor.instagramUrl ? <LinkOut icon="instagram" label="Instagram" url={vendor.instagramUrl} /> : null}
            {vendor.websiteUrl ? <LinkOut icon="globe" label="אתר" url={vendor.websiteUrl} /> : null}
          </View>
        ) : null}
        {footer}
        {onReport ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onReport({ kind: 'vendor', id: vendor.id })}
            style={styles.reportVendor}>
            <Feather name="flag" size={13} color={colors.inkMuted} />
            <Text variant="caption" color={colors.inkMuted} style={styles.reportLink}>
              דיווח על העסק
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function Section({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text variant="h2" style={{ flex: 1 }}>
          {title}
        </Text>
        {meta ? (
          <Text variant="caption" color={colors.inkMuted}>
            {meta}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Placeholder({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.placeholder}>
      <Feather name="plus" size={16} color={colors.inkSoft} />
      <Text variant="bodySmall" color={colors.inkSoft}>
        {text}
      </Text>
    </Pressable>
  );
}

function Meta({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.meta}>
      <Feather name={icon} size={14} color={colors.inkSoft} />
      <Text variant="bodySmall" color={colors.inkSoft}>
        {text}
      </Text>
    </View>
  );
}

function Action({ icon, label, onPress, active }: { icon: IconName; label: string; onPress?: () => void; active?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}>
      <View style={[styles.actionIcon, active && { backgroundColor: colors.accent }]}>
        <Feather name={icon} size={20} color={active ? colors.inverse : colors.accent} />
      </View>
      <Text variant="caption" align="center">
        {label}
      </Text>
    </Pressable>
  );
}

function LinkOut({ icon, label, url }: { icon: IconName; label: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => Linking.openURL(url)} style={styles.linkOut}>
      <Feather name={icon} size={16} color={colors.ink} />
      <Text variant="bodySmall">{label}</Text>
    </Pressable>
  );
}

/**
 * Instagram-like grid: three square tiles per row; videos marked with a play icon.
 * A tap opens the viewer, or with `onOpen` the owner's viewer.
 */
function Gallery({
  media,
  width,
  onAdd,
  status,
  onOpen,
}: {
  media: VendorMediaDTO[];
  width: number;
  onAdd?: () => void;
  status?: string | null;
  onOpen?: (index: number) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const gap = 3;
  const tile = Math.floor((width - gap * 2) / 3);
  const current = open != null ? media[open] : null;
  return (
    <>
      <View style={[styles.grid, { gap }]}>
        {onAdd ? (
          <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="הוספת תמונות וסרטונים" style={[styles.addTile, { width: tile, height: tile }]}>
            <Feather name="plus" size={26} color={colors.ink} />
            <Text variant="caption" align="center">
              {status ?? 'הוספה'}
            </Text>
          </Pressable>
        ) : null}
        {media.map((m, i) => (
          <Pressable
            key={m.id}
            onPress={() => (onOpen ? onOpen(i) : setOpen(i))}
            accessibilityRole="imagebutton"
            accessibilityLabel={m.caption ?? (m.kind === 'video' ? 'סרטון' : 'תמונה')}>
            {m.kind === 'video' ? (
              <View style={[styles.videoTile, { width: tile, height: tile }]}>
                <Feather name="play" size={24} color={colors.inverse} />
              </View>
            ) : (
              <Image source={m.url} style={{ width: tile, height: tile }} contentFit="cover" transition={150} />
            )}
          </Pressable>
        ))}
      </View>
      <Modal visible={current != null} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        <Pressable style={styles.viewer} onPress={() => setOpen(null)} accessibilityLabel="סגירה">
          {current?.kind === 'video' ? (
            <VideoViewer url={current.url} />
          ) : current ? (
            <Image source={current.url} style={{ width: '100%', height: '100%' }} contentFit="contain" />
          ) : null}
          {current?.caption ? (
            <Text variant="bodySmall" color={colors.inverse} align="center" style={styles.viewerCaption}>
              {current.caption}
            </Text>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

export function VideoViewer({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = true;
    p.play();
  });
  return <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="contain" nativeControls />;
}

const styles = StyleSheet.create({
  reply: { marginTop: 4, gap: 2, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.offWhite },
  hero: { width: '100%', backgroundColor: colors.stone },
  heroEmpty: { alignItems: 'center', justifyContent: 'center', gap: space.xs },
  camera: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.94)',
    borderWidth: hairline,
    borderColor: colors.line,
  },
  heroCamera: { bottom: space.md, width: 32, height: 32, borderRadius: 16 },
  logoWrap: { width: 80, height: 80, marginTop: -40 },
  logoCamera: { bottom: -2, ...atEnd(-2), width: 26, height: 26, borderRadius: 13 },
  body: { paddingHorizontal: space.lg, gap: space.xl, paddingBottom: space.xl },
  identity: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  logo: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginTop: -40,
    backgroundColor: colors.offWhite,
    borderWidth: 3,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoImg: { width: '100%', height: '100%' },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: -space.md },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: {
    flexDirection: 'row',
    borderTopWidth: hairline,
    borderBottomWidth: hairline,
    borderColor: colors.line,
    paddingVertical: space.md,
  },
  action: { flex: 1, alignItems: 'center', gap: 6 },
  actionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  section: { gap: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  placeholder: { borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, backgroundColor: colors.offWhite },
  pkg: { gap: space.sm, paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  pkgHead: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  price: { fontFamily: fonts.display, fontSize: 20, color: colors.ink },
  includeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  reviewFoot: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  reportLink: { textDecorationLine: 'underline' },
  reportVendor: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 6, paddingVertical: space.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  addTile: { borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: colors.offWhite, borderWidth: 1, borderColor: colors.line, borderStyle: 'dashed' },
  videoTile: { backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center' },
  links: { flexDirection: 'row', gap: space.lg },
  linkOut: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: space.xs },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)', padding: space.lg },
  viewerCaption: { position: 'absolute', bottom: space.xl, left: space.lg, right: space.lg },
});

