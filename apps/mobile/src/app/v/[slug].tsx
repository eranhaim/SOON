import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import type { VendorPublicDTO } from '@soon/shared';

import { Button } from '@/components/Button';
import { ReportSheet, type ReportTarget } from '@/components/ReportSheet';
import { Loading, Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { InquirySheet, MatchCallSheet, ReviewSheet, type ContactVia, type InquiryKind } from '@/components/VendorContact';
import { VendorPage } from '@/components/VendorPage';
import { IconButton } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { notify } from '@/lib/confirm';
import { shareVendorLink } from '@/lib/links';
import { useSavedIds, useToggleSave } from '@/lib/saved';
import { useSessionUser } from '@/lib/session';
import { useWedding } from '@/lib/wedding';
import { atEnd, atStart, colors, space } from '@/theme/tokens';

/**
 * Vendor page. Public share link /v/<slug> (Instagram, WhatsApp…); inside the couple app it is
 * /couple/vendors/<vendor id> (that route renders this screen), so the bars stay and the address is stable.
 * Couples act on it (save, message, availability, quote, match call, review); visitors are sent
 * to sign up as a couple and come back here. With ?preview=1 it is the vendor's own preview (spec §9).
 * With ?chat=1 (the vendor's "link to chat with us", e.g. in an Instagram bio) the message box opens
 * for a couple; a visitor signs up first and comes back to it.
 */
export default function VendorPublic() {
  const { slug, id, preview, chat } = useLocalSearchParams<{ slug?: string; id?: string; preview?: string; chat?: string }>();
  const wantsChat = chat === '1' && !preview;
  /** The server finds the vendor by id or by slug. */
  const key = id ?? slug ?? '';
  const [vendor, setVendor] = useState<VendorPublicDTO | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const { role, isPending: sessionPending } = useSessionUser();
  const wedding = useWedding();
  const savedIds = useSavedIds();
  const toggleSave = useToggleSave();
  const [inquiry, setInquiry] = useState<InquiryKind | null>(null);
  const [callOpen, setCallOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const chatOpened = useRef(false);

  const fetchVendor = useCallback(() => api<VendorPublicDTO>(`/api/vendors/${encodeURIComponent(key)}`), [key]);
  const failState = (err: unknown) => (err instanceof ApiError && err.status === 404 ? 'missing' : 'error');

  /** Manual retry. */
  const load = useCallback(async () => {
    setState('loading');
    try {
      setVendor(await fetchVendor());
      setState('ok');
    } catch (err) {
      setState(failState(err));
    }
  }, [fetchVendor]);

  useEffect(() => {
    let alive = true;
    fetchVendor()
      .then((v) => alive && (setVendor(v), setState('ok')))
      .catch((err) => alive && setState(failState(err)));
    return () => {
      alive = false;
    };
  }, [fetchVendor]);

  // ?chat=1: a couple lands straight in the message box (once).
  useEffect(() => {
    if (!wantsChat || chatOpened.current || state !== 'ok' || sessionPending || role !== 'couple') return;
    chatOpened.current = true;
    setInquiry('message');
  }, [wantsChat, state, sessionPending, role]);

  if (state === 'loading') return <Loading />;
  if (state !== 'ok' || !vendor) {
    return (
      <Screen back backTo="/" title={state === 'missing' ? 'העמוד לא נמצא' : 'לא הצלחנו לטעון'}>
        <Text color={colors.inkSoft}>
          {state === 'missing' ? 'ייתכן שהעסק עדיין לא פורסם.' : 'בדקו את החיבור ונסו שוב.'}
        </Text>
        {state === 'error' ? <Button label="נסו שוב" onPress={load} /> : null}
      </Screen>
    );
  }

  const isCouple = role === 'couple';
  /** Visitors sign up as a couple, then return to this page (with `chatAfter`, to the message box). */
  const joinFirst = (chatAfter = wantsChat) =>
    router.push({
      pathname: '/sign-in',
      params: { role: 'couple', mode: 'signup', next: `/v/${vendor.slug}${chatAfter ? '?chat=1' : ''}` },
    } as unknown as Href);

  function couple(fn: () => void, chatAfter = wantsChat) {
    return () => {
      if (sessionPending) return;
      if (isCouple) return fn();
      if (!role) return joinFirst(chatAfter);
      notify('לזוגות בלבד', 'פנייה לספקים זמינה מחשבון של זוג.');
    };
  }

  const onAction = preview
    ? undefined
    : (action: 'save' | InquiryKind) =>
        couple(
          () => {
            if (action === 'save') toggleSave(vendor.id, !savedIds.has(vendor.id));
            else setInquiry(action);
          },
          wantsChat || action === 'message',
        )();

  /** A couple who may not review yet picks a way to contact the vendor from the review sheet. */
  const contactFromReview = (via: ContactVia) => {
    const open = () => (via === 'message' ? setInquiry('message') : setCallOpen(true));
    // iOS does not present a modal while the previous one is still sliding away.
    if (Platform.OS === 'ios') setTimeout(open, 450);
    else open();
  };

  return (
    <Screen contentStyle={{ padding: 0, gap: 0 }}>
      {preview ? (
        <View style={{ backgroundColor: colors.accent, padding: space.sm }}>
          <Text variant="caption" color={colors.inverse} align="center">
            תצוגה מקדימה — כך זוגות יראו את העמוד שלכם
          </Text>
        </View>
      ) : null}
      {wantsChat && !role && !sessionPending ? (
        <View style={{ backgroundColor: colors.accentSoft, padding: space.md, gap: space.sm }}>
          <Text variant="label" align="center">
            {`רוצים לכתוב ל־${vendor.businessName}?`}
          </Text>
          <Text variant="caption" color={colors.inkSoft} align="center">
            הצטרפו ל־SOON בחינם, ותחזרו לכאן עם חלון ההודעה מוכן.
          </Text>
          <Button size="sm" icon="message-circle" label="הרשמה ושליחת הודעה" onPress={() => joinFirst(true)} />
        </View>
      ) : null}
      <View>
        <VendorPage
          vendor={vendor}
          saved={savedIds.has(vendor.id)}
          onAction={onAction}
          onMatchCall={preview ? undefined : couple(() => setCallOpen(true))}
          onWriteReview={preview ? undefined : couple(() => setReviewOpen(true))}
          onReport={preview || !role ? undefined : setReport}
          footer={
            !role && !sessionPending && !preview ? (
              <View style={{ gap: space.sm, paddingVertical: space.lg }}>
                <Text variant="h3" align="center">
                  מתחתנים? הצטרפו ל־SOON
                </Text>
                <Text variant="bodySmall" color={colors.inkSoft} align="center">
                  שלחו הודעה, בדקו זמינות וקבעו שיחת התאמה עם כל הספקים במקום אחד.
                </Text>
                <Button label="הרשמה חינם" onPress={() => joinFirst()} />
              </View>
            ) : null
          }
        />
        <View style={{ position: 'absolute', top: space.md, ...atStart(space.md) }}>
          <IconButton
            icon="chevron-right"
            label="חזרה"
            size={20}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          />
        </View>
        <View style={{ position: 'absolute', top: space.md, ...atEnd(space.md) }}>
          <IconButton icon="share-2" label="שיתוף העמוד" size={18} onPress={() => void shareVendorLink(vendor)} />
        </View>
      </View>

      <InquirySheet vendor={vendor} kind={inquiry} weddingDate={wedding.data?.wedding?.weddingDate ?? null} onClose={() => setInquiry(null)} />
      <MatchCallSheet vendor={vendor} visible={callOpen} onClose={() => setCallOpen(false)} />
      <ReportSheet target={report} onClose={() => setReport(null)} />
      <ReviewSheet
        vendor={vendor}
        visible={reviewOpen}
        onClose={() => {
          setReviewOpen(false);
          // Refresh the rating in the header after a review was published.
          fetchVendor().then(setVendor, () => undefined);
        }}
        onContact={contactFromReview}
      />
    </Screen>
  );
}
