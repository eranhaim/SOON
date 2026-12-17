/**
 * "הזמנה באנימציה": the premium animated invitation site (/s/<slug>) in the wedding-site screen.
 * Template gallery (demo / with our details), one-time purchase, then template switch and sharing.
 */
import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import { formatAgorot, PREMIUM_TEMPLATES, premiumTemplateName, type PremiumSiteDTO, type PremiumTemplateId } from '@soon/shared';

import { Button } from '@/components/Button';
import { PressableScale } from '@/components/motion';
import { Text } from '@/components/Text';
import { Card, IconButton, SectionTitle } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { notify } from '@/lib/confirm';
import { copyLink } from '@/lib/links';
import { useApiMutation, useApiQuery } from '@/lib/query';
import { PAYMENTS_IN_APP } from '@/lib/store';
import { colors, fonts, radius, shadow, space } from '@/theme/tokens';

export const PREMIUM_KEY = ['premium-site'] as const;

/** /s/ pages are served by the API server (the same origin as the web app in production). */
const siteUrl = (path: string) => `${API_URL}${path}`;

const openNewTab = (url: string) => (Platform.OS === 'web' ? void window.open(url, '_blank', 'noopener') : void Linking.openURL(url));
const goToPayment = (url: string) => (Platform.OS === 'web' ? void (window.location.href = url) : void Linking.openURL(url));

/** `returnedPurchaseId`: the payment page sent the couple back here (?premium=<id>). */
export function PremiumSite({ names, returnedPurchaseId }: { names: string; returnedPurchaseId?: string }) {
  const qc = useQueryClient();
  const q = useApiQuery<PremiumSiteDTO>(PREMIUM_KEY, '/api/weddings/me/premium-site', {
    // Right after the payment page the provider's notification may still be on its way.
    refetchInterval: (query) => {
      const d = query.state.data;
      const p = returnedPurchaseId ? d?.purchases.find((x) => x.id === returnedPurchaseId) : undefined;
      return p?.status === 'pending' ? 3000 : false;
    },
  });
  const switchTpl = useApiMutation<PremiumSiteDTO>({ setData: PREMIUM_KEY });
  const [selected, setSelected] = useState<PremiumTemplateId | null>(null);
  const [buying, setBuying] = useState(false);
  const [error, setError] = useState<string>();

  const returned = returnedPurchaseId ? q.data?.purchases.find((x) => x.id === returnedPurchaseId) : undefined;
  const announced = useRef(false);
  useEffect(() => {
    if (returned?.status === 'paid' && !announced.current) {
      announced.current = true;
      notify('ההזמנה באנימציה נפתחה', 'אפשר לבחור עיצוב ולשלוח את הקישור לאורחים', 'success');
    }
  }, [returned?.status]);

  if (!q.data) {
    return q.isError ? (
      <Card>
        <Text variant="bodySmall" color={colors.danger}>
          {errorMessage(q.error, 'לא הצלחנו לטעון את ההזמנה באנימציה')}
        </Text>
      </Card>
    ) : null;
  }
  const d = q.data;
  const ready = new Set(d.availableTemplates);
  const choice = selected ?? d.templateId ?? d.availableTemplates[0] ?? null;
  const liveUrl = siteUrl(`/s/${d.slug}`);
  const previewUrl = (id: PremiumTemplateId) => siteUrl(`/s/${d.slug}?${new URLSearchParams({ preview: id, t: d.previewToken })}`);

  async function buy() {
    setBuying(true);
    setError(undefined);
    try {
      const res = await api<{ url: string }>('/api/weddings/me/premium-site/checkout', {
        method: 'POST',
        json: choice ? { templateId: choice } : {},
      });
      goToPayment(res.url);
    } catch (e) {
      setError(errorMessage(e));
      void qc.invalidateQueries({ queryKey: PREMIUM_KEY });
    } finally {
      setBuying(false);
    }
  }

  function activate(id: PremiumTemplateId) {
    setError(undefined);
    switchTpl.mutate(
      { path: '/api/weddings/me/premium-site', method: 'PUT', json: { templateId: id } },
      { onSuccess: () => notify(`העיצוב הוחלף ל"${premiumTemplateName(id)}"`), onError: (e) => setError(errorMessage(e)) },
    );
  }

  const shareText = `${names} מתחתנים! כל הפרטים ואישור הגעה כאן:\n${liveUrl}`;

  return (
    <Card style={{ gap: space.md }}>
      <SectionTitle eyebrow={d.purchased ? 'פעיל' : 'פרימיום'}>הזמנה באנימציה</SectionTitle>
      <Text variant="bodySmall" color={colors.inkSoft}>
        אתר הזמנה עם אנימציות שנפתחות בגלילה, שנראה מצוין בטלפון ובוואטסאפ. תשלום אחד, ואחריו אפשר להחליף עיצוב מתי שרוצים.
      </Text>

      {returned ? <PaymentResult status={returned.status} /> : null}

      {d.purchased ? (
        <View style={styles.shareBox}>
          <View style={styles.shareTop}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label" style={{ fontFamily: fonts.bodyMedium }}>
                {`העיצוב הפעיל: ${premiumTemplateName(d.templateId) ?? '—'}`}
              </Text>
              <Text variant="caption" color={colors.inkSoft} numberOfLines={1} style={{ writingDirection: 'ltr', textAlign: 'right' }}>
                {liveUrl.replace(/^https?:\/\//, '')}
              </Text>
            </View>
            <IconButton icon="external-link" label="פתיחה" onPress={() => openNewTab(liveUrl)} />
            <IconButton icon="copy" label="העתקה" onPress={() => void copyLink(liveUrl)} />
          </View>
          {!d.published ? (
            <Text variant="caption" color={colors.danger}>
              האתר עוד לא פורסם: האורחים יראו את הקישור רק אחרי &quot;פרסום האתר&quot; למעלה.
            </Text>
          ) : null}
          <Button label="שליחה בוואטסאפ" icon="message-circle" variant="soft" onPress={() => openNewTab(`https://wa.me/?text=${encodeURIComponent(shareText)}`)} />
        </View>
      ) : null}

      <View style={styles.grid}>
        {PREMIUM_TEMPLATES.map((t) => {
          const isReady = ready.has(t.id);
          const active = d.purchased && d.templateId === t.id;
          const picked = !d.purchased && choice === t.id;
          return (
            <PressableScale
              key={t.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active || picked, disabled: !isReady }}
              disabled={!isReady || d.purchased}
              onPress={() => setSelected(t.id)}
              scaleTo={0.98}
              style={[styles.tile, (active || picked) && styles.tileOn]}>
              <LinearGradient colors={t.colors} style={styles.swatch}>
                <View style={[styles.swatchLine, { backgroundColor: t.accent }]} />
                <Text align="center" color={t.ink} style={styles.swatchName}>
                  {t.name}
                </Text>
                <View style={[styles.swatchLine, { backgroundColor: t.accent }]} />
                {active || picked ? (
                  <View style={styles.badge}>
                    <Feather name="check" size={12} color={colors.inverse} />
                    <Text variant="caption" color={colors.inverse}>
                      {active ? 'פעיל' : 'נבחר'}
                    </Text>
                  </View>
                ) : !isReady ? (
                  <View style={[styles.badge, { backgroundColor: colors.inkSoft }]}>
                    <Text variant="caption" color={colors.inverse}>
                      בקרוב
                    </Text>
                  </View>
                ) : null}
              </LinearGradient>
              <Text variant="caption" color={colors.inkSoft} style={{ minHeight: 32 }}>
                {t.description}
              </Text>
              <View style={{ gap: 6 }}>
                <Button label="צפייה בדוגמה" icon="play" variant="outline" size="sm" disabled={!isReady} onPress={() => openNewTab(siteUrl(`/s/demo/${t.id}`))} />
                <Button label="עם הפרטים שלנו" icon="eye" variant="ghost" size="sm" disabled={!isReady} onPress={() => openNewTab(previewUrl(t.id))} />
                {d.purchased && !active ? (
                  <Button
                    label="בחירה בעיצוב"
                    icon="check"
                    size="sm"
                    disabled={!isReady || switchTpl.isPending}
                    loading={switchTpl.isPending && switchTpl.variables?.json != null && (switchTpl.variables.json as { templateId: string }).templateId === t.id}
                    onPress={() => activate(t.id)}
                  />
                ) : null}
              </View>
            </PressableScale>
          );
        })}
      </View>

      {error ? (
        <Text variant="bodySmall" color={colors.danger}>
          {error}
        </Text>
      ) : null}

      {!d.purchased ? (
        <View style={styles.buyRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.price}>{formatAgorot(d.priceAgorot)}</Text>
            <Text variant="caption" color={colors.inkMuted}>
              {d.paymentsLive ? 'תשלום חד־פעמי · כל העיצובים כלולים' : 'תשלום חד־פעמי · מצב בדיקה, לא מתבצע חיוב'}
            </Text>
          </View>
          {PAYMENTS_IN_APP ? (
            <Button
              label="לרכישה"
              icon="lock"
              loading={buying}
              disabled={!d.paymentsAvailable || !d.availableTemplates.length || returned?.status === 'pending'}
              onPress={() => void buy()}
            />
          ) : null}
        </View>
      ) : null}
      {!d.purchased && !d.paymentsAvailable ? (
        <Text variant="caption" color={colors.inkMuted}>
          התשלומים עוד לא פעילים. נסו שוב בקרוב.
        </Text>
      ) : null}
    </Card>
  );
}

function PaymentResult({ status }: { status: 'pending' | 'paid' | 'failed' }) {
  const failed = status === 'failed';
  return (
    <View style={[styles.result, failed && { backgroundColor: colors.dangerSoft }, status === 'paid' && { backgroundColor: colors.successSoft }]}>
      <Feather
        name={status === 'paid' ? 'check-circle' : failed ? 'x-circle' : 'clock'}
        size={18}
        color={failed ? colors.danger : status === 'paid' ? colors.success : colors.accent}
      />
      <Text variant="body" style={{ flex: 1 }}>
        {status === 'paid' ? 'התשלום התקבל. ההזמנה באנימציה פתוחה!' : failed ? 'התשלום לא הושלם, ולא חויבתם. אפשר לנסות שוב.' : 'מאשרים את התשלום…'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  tile: {
    flexGrow: 1,
    flexBasis: 150,
    maxWidth: 260,
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  tileOn: { borderColor: colors.accent, ...shadow.sm },
  swatch: { height: 130, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', gap: 10, overflow: 'hidden' },
  swatchLine: { width: 36, height: 1.5, borderRadius: 1 },
  swatchName: { fontFamily: fonts.display, fontSize: 26, lineHeight: 34 },
  badge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  shareBox: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite },
  shareTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  buyRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.goldSoft },
  price: { fontFamily: fonts.display, fontSize: 26, lineHeight: 32, color: colors.ink },
  result: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.accentSoft },
});
