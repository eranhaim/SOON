import Feather from '@expo/vector-icons/Feather';
import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import {
  isValidPhone,
  MIN_GALLERY_PHOTOS,
  OTHER_CATEGORY,
  PLANS,
  PRODUCER_CATEGORY,
  shekelsToAgorot,
  vendorOnboardingSchema,
  type PlanKey,
  type RegionSlug,
  type VendorOwnerDTO,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { PressableScale } from '@/components/motion';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { AboutField, CategoryPicker, customCategoryError, PriceFields, RegionPicker } from '@/components/VendorFields';
import { COVER_ASPECT } from '@/components/VendorPage';
import { api, errorMessage } from '@/lib/api';
import { useSessionUser } from '@/lib/session';
import { useVendor } from '@/lib/vendor-context';
import { galleryCount, useMediaTools } from '@/lib/vendor-media';
import { atStart, colors, fonts, hairline, radius, shadow, space } from '@/theme/tokens';

/** Four short steps create the profile; the fifth (cover, logo, photos) is optional. */
const STEPS = 5;

/** Short steps (spec §3 spirit: short questions, finish the rest later). */
export default function VendorOnboarding() {
  const { vendor, loading, setVendor } = useVendor();
  const { user } = useSessionUser();
  const [step, setStep] = useState(1);
  const [firstName, setFirstName] = useState(() => (user?.name ?? '').trim().split(/\s+/)[0] ?? '');
  const [businessName, setBusinessName] = useState('');
  const [category, setCategory] = useState<string>();
  const [customCategory, setCustomCategory] = useState('');
  const [regions, setRegions] = useState<RegionSlug[]>([]);
  const [phone, setPhone] = useState('');
  const [price, setPrice] = useState({ from: '', to: '', hidden: false });
  const [about, setAbout] = useState('');
  // Basic by default: a paid plan is a conscious choice (SOON-013).
  const [plan, setPlan] = useState<PlanKey>('basic');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // After "יצירת הפרופיל" the vendor exists, but the optional design step still shows.
  const [designing, setDesigning] = useState(false);

  if (loading) return <Loading />;

  const progress = (
    <View style={{ gap: space.sm, marginTop: space.xl }}>
      <Text variant="caption" color={colors.inkMuted} style={{ letterSpacing: 3 }}>
        {`שלב ${step} מתוך ${STEPS}`}
      </Text>
      <View style={styles.progress}>
        {Array.from({ length: STEPS }, (_, i) => (
          <View key={i} style={[styles.progressSeg, i < step && styles.progressOn]} />
        ))}
      </View>
    </View>
  );

  if (vendor && designing) {
    return (
      <Screen maxWidth={560}>
        {progress}
        <DesignStep onDone={() => router.replace('/vendor')} />
      </Screen>
    );
  }
  if (vendor) return <Redirect href="/vendor" />;

  const canNext =
    step === 1
      ? firstName.trim().length >= 2 &&
        businessName.trim().length >= 2 &&
        Boolean(category) &&
        !customCategoryError(category, customCategory)
      : step === 2
        ? regions.length > 0 && isValidPhone(phone.trim())
        : true;

  async function finish() {
    setError(undefined);
    const payload = {
      firstName,
      businessName,
      category,
      customCategory: category === OTHER_CATEGORY ? customCategory.trim() : undefined,
      phone,
      regions,
      plan,
      about: about.trim() || undefined,
      priceFrom: price.hidden ? undefined : (shekelsToAgorot(price.from) ?? undefined),
      priceTo: price.hidden ? undefined : (shekelsToAgorot(price.to) ?? undefined),
    };
    const parsed = vendorOnboardingSchema.safeParse(payload);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'בדקו את הפרטים');
    setBusy(true);
    try {
      const created = await api<VendorOwnerDTO>('/api/vendors', { method: 'POST', json: parsed.data });
      setDesigning(true);
      setStep(STEPS);
      setVendor(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen maxWidth={560}>
      {progress}

      {step === 1 && (
        <>
          <Text variant="h1">נעים להכיר</Text>
          <TextField label="שם פרטי" value={firstName} onChangeText={setFirstName} autoComplete="given-name" maxLength={40} />
          <TextField label="שם העסק" value={businessName} onChangeText={setBusinessName} maxLength={100} />
          <View style={{ gap: space.sm }}>
            <Text variant="caption" color={colors.inkSoft}>
              תחום
            </Text>
            <CategoryPicker
              value={category}
              onChange={setCategory}
              custom={customCategory}
              onCustomChange={setCustomCategory}
              customError={customCategory ? (customCategoryError(category, customCategory) ?? undefined) : undefined}
            />
            {category === PRODUCER_CATEGORY ? (
              <Text variant="caption" color={colors.inkSoft}>
                מפיקות מקבלות בהמשך גם את כלי ניהול ההפקות.
              </Text>
            ) : null}
          </View>
        </>
      )}

      {step === 2 && (
        <>
          <Text variant="h1">איפה אתם עובדים?</Text>
          <View style={{ gap: space.sm }}>
            <Text variant="caption" color={colors.inkSoft}>
              אזורי שירות (אפשר לבחור כמה, או את כל הארץ)
            </Text>
            <RegionPicker value={regions} onChange={setRegions} />
          </View>
          <TextField
            label="טלפון העסק"
            ltr
            placeholder="050-1234567"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            error={phone.trim().length >= 9 && !isValidPhone(phone.trim()) ? 'מספר הטלפון לא תקין' : undefined}
          />
        </>
      )}

      {step === 3 && (
        <>
          <Text variant="h1">מחירים ומילה עליכם</Text>
          <Text variant="bodySmall" color={colors.inkSoft}>
            אפשר לדלג ולהשלים אחר כך.
          </Text>
          <PriceFields from={price.from} to={price.to} hidden={price.hidden} onChange={setPrice} />
          <AboutField value={about} onChange={setAbout} facts={{ businessName, category, customCategory, regions }} />
        </>
      )}

      {step === 4 && (
        <>
          <Text variant="h1">בחרו מסלול</Text>
          <View style={styles.trial}>
            <Feather name="gift" size={18} color={colors.accent} />
            <Text variant="bodySmall" style={{ flex: 1 }}>
              חודש ראשון חינם במסלולי Pro ו־Premium. Basic חינם תמיד. בלי התחייבות, ואפשר להחליף מסלול בכל רגע.
            </Text>
          </View>
          <View style={{ gap: space.md }}>
            {PLANS.map((p) => {
              const on = plan === p.key;
              return (
                <PressableScale
                  key={p.key}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  scaleTo={0.98}
                  onPress={() => setPlan(p.key)}
                  style={[styles.plan, on && styles.planOn]}>
                  <View style={styles.planHead}>
                    <View style={{ flex: 1 }}>
                      <Text variant="h2">{p.name}</Text>
                      <Text variant="bodySmall" color={colors.inkSoft}>
                        {p.tagline}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={styles.planPrice}>{p.priceMonthly ? `₪${p.priceMonthly}` : 'חינם'}</Text>
                      {p.priceMonthly ? (
                        <Text variant="caption" color={colors.inkMuted}>
                          לחודש, אחרי החודש החינמי
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  {p.features.map((f) => (
                    <View key={f} style={styles.feature}>
                      <Feather name="check" size={14} color={on ? colors.accent : colors.gold} />
                      <Text variant="bodySmall" style={{ flex: 1 }}>
                        {f}
                      </Text>
                    </View>
                  ))}
                </PressableScale>
              );
            })}
          </View>
        </>
      )}

      {error ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error}
        </Text>
      ) : null}

      <View style={styles.footer}>
        {step > 1 ? <Button variant="ghost" label="הקודם" onPress={() => setStep(step - 1)} style={{ flex: 1 }} /> : null}
        {step < STEPS - 1 ? (
          <Button label="המשך" disabled={!canNext} onPress={() => setStep(step + 1)} style={{ flex: 2 }} />
        ) : (
          <Button label="יצירת הפרופיל" loading={busy} onPress={finish} style={{ flex: 2 }} />
        )}
      </View>
    </Screen>
  );
}

/**
 * The optional last step, after the profile exists: cover, logo and the first photos, with the same
 * upload and crop tools as the business page. "דלג, אעשה אחר כך" goes straight to the app.
 */
function DesignStep({ onDone }: { onDone: () => void }) {
  const tools = useMediaTools();
  const { vendor, busy } = tools;
  const window = useWindowDimensions();
  const width = Math.min(window.width, 560) - space.lg * 2;
  const tile = Math.floor((width - space.sm * 3) / 4);
  const uploading = !!busy && typeof busy === 'object' && 'total' in busy ? busy : null;
  const started = Boolean(vendor.coverUrl || vendor.logoUrl || vendor.media.length);
  const missing = MIN_GALLERY_PHOTOS - vendor.media.length;

  return (
    <>
      <Text variant="h1">עיצוב העמוד</Text>
      <Text variant="bodySmall" color={colors.inkSoft}>
        הפרופיל נוצר. זוגות מתאהבים קודם בתמונות: הוסיפו קאבר, לוגו וכמה תמונות מהעבודות שלכם. אפשר גם לדלג ולהשלים אחר כך.
      </Text>

      <View>
        <Pressable
          onPress={() => void tools.chooseSingle('cover')}
          disabled={busy === 'cover'}
          accessibilityRole="button"
          accessibilityLabel={vendor.coverUrl ? 'החלפת תמונת הקאבר' : 'הוספת תמונת קאבר'}
          style={[styles.designCover, { height: Math.round(width / COVER_ASPECT) }]}>
          {vendor.coverUrl ? (
            <Image source={vendor.coverUrl} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : (
            <View style={styles.designEmpty}>
              <Feather name="image" size={24} color={colors.stoneDeep} />
              <Text variant="caption" color={colors.inkSoft}>
                תמונת קאבר
              </Text>
            </View>
          )}
          {busy === 'cover' ? (
            <View style={[StyleSheet.absoluteFill, styles.designBusy]}>
              <ActivityIndicator color={colors.inverse} />
            </View>
          ) : null}
        </Pressable>
        <Pressable
          onPress={() => void tools.chooseSingle('logo')}
          disabled={busy === 'logo'}
          accessibilityRole="button"
          accessibilityLabel={vendor.logoUrl ? 'החלפת הלוגו' : 'הוספת לוגו'}
          style={[styles.designLogo, atStart(space.md)]}>
          {vendor.logoUrl ? <Image source={vendor.logoUrl} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          {busy === 'logo' ? (
            <ActivityIndicator color={colors.ink} />
          ) : !vendor.logoUrl ? (
            <Text variant="caption" color={colors.inkSoft}>
              לוגו
            </Text>
          ) : null}
        </Pressable>
      </View>
      <Text variant="caption" color={colors.inkMuted} style={{ marginTop: space.lg }}>
        הקישו על הקאבר או על הלוגו כדי לבחור תמונה. לפני השמירה תוכלו למקם ולחתוך.
      </Text>

      <View style={{ gap: space.sm }}>
        <View style={styles.designHead}>
          <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
            תמונות מהעבודות שלכם
          </Text>
          <Text variant="caption" color={colors.inkMuted}>
            {galleryCount(tools.count)}
          </Text>
        </View>
        <View style={styles.designGrid}>
          {vendor.media.map((m) =>
            m.kind === 'video' ? (
              <View key={m.id} style={[styles.designTile, styles.designVideo, { width: tile, height: tile }]}>
                <Feather name="play" size={18} color={colors.inverse} />
              </View>
            ) : (
              <Image key={m.id} source={m.url} style={[styles.designTile, { width: tile, height: tile }]} contentFit="cover" />
            ),
          )}
          {!tools.full ? (
            <Pressable
              onPress={() => void tools.addMedia()}
              disabled={!!uploading}
              accessibilityRole="button"
              accessibilityLabel="הוספת תמונות"
              style={[styles.designTile, styles.designAdd, { width: tile, height: tile }]}>
              {uploading ? (
                <>
                  <ActivityIndicator color={colors.ink} />
                  <Text variant="caption">{`${uploading.done + 1}/${uploading.total}`}</Text>
                </>
              ) : (
                <Feather name="plus" size={22} color={colors.ink} />
              )}
            </Pressable>
          ) : null}
        </View>
        <Text variant="caption" color={colors.inkSoft}>
          {missing > 0
            ? `עוד ${missing === 1 ? 'תמונה אחת' : `${missing} תמונות`}, קאבר וטקסט אודות, והעמוד מוכן לשליחה לאישור.`
            : 'מעולה. סדר, כיתובים וחיתוך אפשר לשנות בכל זמן בעמוד העסק.'}
        </Text>
      </View>

      {tools.cropper}

      <View style={styles.footer}>
        {started ? (
          <Button label="סיום" icon="check" disabled={!!busy} onPress={onDone} style={{ flex: 1 }} />
        ) : (
          <Button variant="outline" label="דלג, אעשה אחר כך" disabled={!!busy} onPress={onDone} style={{ flex: 1 }} />
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  designCover: { width: '100%', borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.stone },
  designEmpty: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  designBusy: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.3)' },
  designLogo: {
    position: 'absolute',
    bottom: -space.lg,
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.offWhite,
    borderWidth: 3,
    borderColor: colors.background,
  },
  designHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  designGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  designTile: { borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.stone },
  designVideo: { backgroundColor: colors.night, alignItems: 'center', justifyContent: 'center' },
  designAdd: {
    borderWidth: hairline,
    borderStyle: 'dashed',
    borderColor: colors.stoneDeep,
    backgroundColor: colors.offWhite,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  progress: { flexDirection: 'row', gap: space.xs },
  progressSeg: { flex: 1, height: 3, borderRadius: 2, backgroundColor: colors.line },
  progressOn: { backgroundColor: colors.accent },
  trial: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.accentSoft,
  },
  plan: { gap: space.sm, padding: space.lg, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 2, borderColor: 'transparent', ...shadow.sm },
  planOn: { borderColor: colors.accent, ...shadow.md },
  planHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.xs },
  planPrice: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30, color: colors.ink },
  feature: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  footer: { flexDirection: 'row', gap: space.md, marginTop: space.lg, borderTopWidth: hairline, borderTopColor: colors.line, paddingTop: space.lg },
});
