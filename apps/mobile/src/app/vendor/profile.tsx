import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import {
  agorotToShekelsInput,
  MIN_ABOUT_CHARS,
  OTHER_CATEGORY,
  shekelsToAgorot,
  vendorProfileUpdateSchema,
  type RegionSlug,
} from '@soon/shared';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { SectionTitle } from '@/components/ui';
import { AboutField, CategoryPicker, customCategoryError, PriceFields, RegionPicker } from '@/components/VendorFields';
import { ApiError, errorMessage } from '@/lib/api';
import { useOwnVendor } from '@/lib/vendor-context';
import { colors, space } from '@/theme/tokens';

/** "עריכת פרופיל": the one form for the page's details (spec §9: My Profile / Edit Storefront). */
export default function VendorProfile() {
  const { vendor, mutate } = useOwnVendor();
  const [form, setForm] = useState({
    businessName: vendor.businessName,
    contactFirstName: vendor.contactFirstName ?? '',
    category: vendor.categorySlug,
    customCategory: vendor.customCategory ?? '',
    phone: vendor.phone ?? '',
    email: vendor.email ?? '',
    websiteUrl: vendor.websiteUrl ?? '',
    instagramUrl: vendor.instagramUrl ?? '',
    priceFrom: agorotToShekelsInput(vendor.priceFromAgorot),
    priceTo: agorotToShekelsInput(vendor.priceToAgorot),
    about: vendor.about ?? '',
    cancellationPolicy: vendor.cancellationPolicy ?? '',
  });
  const [regions, setRegions] = useState<RegionSlug[]>(vendor.regions);
  const [noPrice, setNoPrice] = useState(vendor.priceFromAgorot == null && vendor.priceToAgorot == null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string }>();
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    setError(undefined);
    const customError = customCategoryError(form.category, form.customCategory);
    if (customError) return setError({ message: customError, field: 'customCategory' });
    const payload = {
      businessName: form.businessName,
      contactFirstName: form.contactFirstName.trim() || null,
      category: form.category,
      customCategory: form.category === OTHER_CATEGORY ? form.customCategory.trim() : null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      websiteUrl: form.websiteUrl.trim(),
      instagramUrl: form.instagramUrl.trim(),
      priceFrom: noPrice ? null : shekelsToAgorot(form.priceFrom),
      priceTo: noPrice ? null : shekelsToAgorot(form.priceTo),
      about: form.about.trim() || null,
      cancellationPolicy: form.cancellationPolicy.trim() || null,
      regions,
    };
    const parsed = vendorProfileUpdateSchema.safeParse(payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setError({ message: hebrewIssue(issue?.path.join('.') ?? '', issue?.message), field: issue?.path.join('.') });
    }
    setBusy(true);
    try {
      await mutate('/api/vendors/me', { method: 'PATCH', json: payload });
      router.back();
    } catch (err) {
      setError({ message: errorMessage(err), field: err instanceof ApiError ? err.data.field : undefined });
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (f: string) => (error?.field === f ? error.message : undefined);
  const aboutLen = form.about.trim().length;

  return (
    <Screen title="עריכת פרופיל" back backTo="/vendor/business">
      <TextField label="שם פרטי" value={form.contactFirstName} onChangeText={set('contactFirstName')} error={fieldError('contactFirstName')} />
      <TextField label="שם העסק" value={form.businessName} onChangeText={set('businessName')} error={fieldError('businessName')} />

      <View style={{ gap: space.sm }}>
        <SectionTitle>תחום</SectionTitle>
        <CategoryPicker
          value={form.category}
          onChange={set('category')}
          custom={form.customCategory}
          onCustomChange={set('customCategory')}
          customError={fieldError('customCategory')}
        />
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>אזורי שירות</SectionTitle>
        <RegionPicker value={regions} onChange={setRegions} />
        {fieldError('regions') ? (
          <Text variant="caption" color={colors.danger}>
            {fieldError('regions')}
          </Text>
        ) : null}
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>מחירים</SectionTitle>
        <PriceFields
          from={form.priceFrom}
          to={form.priceTo}
          hidden={noPrice}
          onChange={(v) => {
            setNoPrice(v.hidden);
            setForm((f) => ({ ...f, priceFrom: v.from, priceTo: v.to }));
          }}
          errorFrom={fieldError('priceFrom')}
          errorTo={fieldError('priceTo')}
        />
      </View>

      <AboutField
        value={form.about}
        onChange={set('about')}
        facts={{ businessName: form.businessName, category: form.category, customCategory: form.customCategory, regions }}
        error={fieldError('about')}
        footer={
          <Text variant="caption" color={aboutLen >= MIN_ABOUT_CHARS ? colors.inkMuted : colors.inkSoft}>
            {aboutLen >= MIN_ABOUT_CHARS ? `${aboutLen} תווים` : `${aboutLen}/${MIN_ABOUT_CHARS} תווים לפחות לשליחה לאישור`}
          </Text>
        }
      />

      <SectionTitle>יצירת קשר וקישורים</SectionTitle>
      <TextField label="טלפון" ltr keyboardType="phone-pad" value={form.phone} onChangeText={set('phone')} error={fieldError('phone')} />
      <TextField label="אימייל" ltr keyboardType="email-address" autoCapitalize="none" value={form.email} onChangeText={set('email')} error={fieldError('email')} />
      <TextField label="Instagram (קישור)" ltr autoCapitalize="none" placeholder="https://instagram.com/..." value={form.instagramUrl} onChangeText={set('instagramUrl')} error={fieldError('instagramUrl')} />
      <TextField label="אתר" ltr autoCapitalize="none" placeholder="https://..." value={form.websiteUrl} onChangeText={set('websiteUrl')} error={fieldError('websiteUrl')} />

      <TextField
        label="מדיניות ביטול"
        value={form.cancellationPolicy}
        onChangeText={set('cancellationPolicy')}
        multiline
        style={{ minHeight: 100, textAlignVertical: 'top' }}
      />

      {error && !error.field ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error.message}
        </Text>
      ) : null}
      <Button label="שמירה" loading={busy} onPress={save} />
    </Screen>
  );
}

function hebrewIssue(field: string, message?: string) {
  if (message && /[֐-׿]/.test(message)) return message;
  const labels: Record<string, string> = {
    businessName: 'שם העסק קצר מדי',
    phone: 'מספר הטלפון לא תקין',
    email: 'כתובת האימייל לא תקינה',
    websiteUrl: 'הקישור לאתר צריך להתחיל ב־https://',
    instagramUrl: 'הקישור ל־Instagram צריך להתחיל ב־https://',
    regions: 'בחרו לפחות אזור אחד',
  };
  return labels[field] ?? 'בדקו את הפרטים';
}
