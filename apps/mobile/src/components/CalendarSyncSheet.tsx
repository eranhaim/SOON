import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import * as ExpoLinking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

import type { VendorAccountDTO } from '@soon/shared';

import { api, errorMessage } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { copyLink } from '@/lib/links';
import { keys, useApiMutation, useApiQuery } from '@/lib/query';
import { colors, fonts, radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { PressableScale } from './motion';
import { Sheet } from './Sheet';
import { Text } from './Text';

type GoogleStatus = { available: boolean; connected: boolean; email: string | null; lastError: string | null };
const GOOGLE_KEY = ['google-calendar'] as const;

const GOOGLE_RESULT: Record<string, [title: string, message: string, kind: 'success' | 'error' | 'info']> = {
  connected: ['יומן Google חובר', 'יומן "SOON" בחשבון Google שלכם מתעדכן אוטומטית.', 'success'],
  failed: ['החיבור ל־Google נכשל', 'נסו שוב מתפריט הסנכרון.', 'error'],
  cancelled: ['החיבור ל־Google בוטל', 'אפשר לנסות שוב מתפריט הסנכרון.', 'info'],
};

/** Toast for the `google=` result Google's return link carries (connected / failed / cancelled). */
export function notifyGoogleResult(status: string | null | undefined) {
  const r = status ? GOOGLE_RESULT[status] : undefined;
  if (r) notify(...r);
}

/** iPhone, iPad and Mac (the web too: iPadOS presents itself as a Mac). */
function isAppleDevice() {
  if (Platform.OS === 'ios' || Platform.OS === 'macos') return true;
  return Platform.OS === 'web' && typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent);
}

const APPLE_STEPS: { device: string; steps: string[] }[] = [
  {
    device: 'ב־iPhone או ב־iPad',
    steps: ['העתיקו את הקישור.', 'פתחו הגדרות ← יומן ← חשבונות ← הוספת חשבון ← אחר.', 'בחרו "הוספת יומן מנוי", הדביקו את הקישור והקישו "הבא" ואז "שמירה".'],
  },
  {
    device: 'ב־Mac',
    steps: ['העתיקו את הקישור.', 'ביישום יומן (Calendar) בחרו File ← New Calendar Subscription.', 'הדביקו את הקישור, בחרו רענון אוטומטי "Every hour" ולחצו OK.'],
  },
];

/**
 * Connect the vendor's calendars: Google (a separate "SOON" calendar, updated on every change)
 * and a private feed for Apple / Google / Outlook subscriptions (one-way, SOON → calendar).
 */
export function CalendarSyncSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useApiQuery<VendorAccountDTO>(keys.account, '/api/vendors/me/account', { enabled: visible });
  const rotate = useApiMutation<VendorAccountDTO>({ setData: keys.account });
  const google = useApiQuery<GoogleStatus>(GOOGLE_KEY, visible ? '/api/vendors/me/google-calendar' : null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const apple = isAppleDevice();
  const [stepsOpen, setStepsOpen] = useState(!apple);
  const url = q.data?.calendarFeedUrl ?? '';
  const webcal = url.replace(/^https?:\/\//, 'webcal://');
  const g = google.data;

  async function connectGoogle() {
    setConnecting(true);
    let leaving = false;
    try {
      // The app gets Google's answer back through its own link; the web returns to /vendor/calendar.
      const returnTo = Platform.OS === 'web' ? undefined : ExpoLinking.createURL('vendor/calendar');
      const { url: auth } = await api<{ url: string }>('/api/vendors/me/google-calendar/connect', {
        method: 'POST',
        json: returnTo ? { returnTo } : {},
      });
      if (Platform.OS === 'web') {
        leaving = true;
        window.location.href = auth;
        return;
      }
      const res = await WebBrowser.openAuthSessionAsync(auth, returnTo);
      if (res.type === 'success') {
        notifyGoogleResult(/[?&]google=([a-z]+)/.exec(res.url)?.[1]);
        await qc.invalidateQueries({ queryKey: GOOGLE_KEY });
      }
    } catch (err) {
      notify('החיבור ל־Google נכשל', errorMessage(err), 'error');
    } finally {
      if (!leaving) setConnecting(false);
    }
  }

  async function disconnectGoogle() {
    if (!(await confirm('ניתוק מ־Google', 'היומן "SOON" יישאר ב־Google אבל יפסיק להתעדכן.', 'ניתוק'))) return;
    setDisconnecting(true);
    try {
      await api('/api/vendors/me/google-calendar', { method: 'DELETE' });
      await qc.invalidateQueries({ queryKey: GOOGLE_KEY });
      notify('יומן Google נותק');
    } catch (err) {
      notify('הניתוק נכשל', errorMessage(err), 'error');
    } finally {
      setDisconnecting(false);
    }
  }

  function addToApple() {
    if (Platform.OS === 'web') window.location.href = webcal;
    else void Linking.openURL(webcal).catch(() => notify('לא הצלחנו לפתוח את היומן', 'העתיקו את הקישור והוסיפו אותו לפי השלבים.', 'error'));
  }

  return (
    <Sheet visible={visible} onClose={onClose} eyebrow="יומן" title="סנכרון ליומן שלכם">
      <Text variant="bodySmall" color={colors.inkSoft}>
        האירועים, הפגישות והימים החסומים מ־SOON יופיעו ביומן שבטלפון ויתעדכנו לבד. כל אירוע מופיע פעם אחת ומתעדכן במקום, בלי כפילויות.
      </Text>

      {g?.available ? (
        <View style={styles.google}>
          <View style={styles.boxHead}>
            <Feather name={g.connected ? 'check-circle' : 'calendar'} size={18} color={g.connected ? colors.success : colors.accent} />
            <Text variant="label" style={{ flex: 1 }}>
              {g.connected ? 'מחובר ליומן Google' : 'יומן Google · חיבור בלחיצה אחת'}
            </Text>
          </View>
          <Text variant="caption" color={colors.inkSoft}>
            {g.connected
              ? `יומן "SOON" ב־${g.email ?? 'חשבון Google שלכם'} מתעדכן מיד בכל שינוי.`
              : `החיבור משתמש בחשבון Google שלכם${g.email ? ` (${g.email})` : ''}. ניצור יומן נפרד בשם "SOON" תחת "היומנים שלי", והוא יתעדכן מיד בכל שינוי.`}
          </Text>
          {g.lastError ? (
            <Text variant="caption" color={colors.danger}>
              {`הסנכרון האחרון נכשל: ${g.lastError}`}
            </Text>
          ) : null}
          {g.connected ? (
            <Button size="sm" variant="ghost" label="ניתוק" loading={disconnecting} onPress={disconnectGoogle} />
          ) : (
            <Button label="חיבור ליומן Google" icon="calendar" loading={connecting} onPress={connectGoogle} />
          )}
        </View>
      ) : null}
      {google.isError ? (
        <Text variant="caption" color={colors.danger}>
          {`לא הצלחנו לבדוק את החיבור ל־Google: ${errorMessage(google.error)}`}
        </Text>
      ) : null}

      <Button
        label={g?.available ? 'מנוי ב־Google Calendar (תחת "יומנים אחרים")' : 'הוספה ל־Google Calendar'}
        icon="calendar"
        variant={g?.available ? 'outline' : 'primary'}
        disabled={!url}
        onPress={() => Linking.openURL(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`)}
      />

      <View style={styles.apple}>
        <View style={styles.boxHead}>
          <Feather name="smartphone" size={18} color={colors.accent} />
          <Text variant="label" style={{ flex: 1 }}>
            יומן Apple (iPhone / iPad / Mac)
          </Text>
        </View>
        {apple ? <Button label="הוספה ליומן של Apple" icon="plus" disabled={!url} onPress={addToApple} /> : null}
        <Button label="העתקת הקישור" icon="copy" variant="outline" disabled={!url} onPress={() => copyLink(url)} />
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ expanded: stepsOpen }}
          onPress={() => setStepsOpen(!stepsOpen)}
          style={styles.stepsToggle}>
          <Text variant="label" color={colors.accent}>
            {apple ? 'לא נפתח? כך מוסיפים ידנית' : 'כך מוסיפים את היומן ב־iPhone או ב־Mac'}
          </Text>
          <Feather name={stepsOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
        </PressableScale>
        {stepsOpen
          ? APPLE_STEPS.map((d) => (
              <View key={d.device} style={{ gap: 6 }}>
                <Text variant="bodySmall" style={{ fontFamily: fonts.bodyMedium }}>
                  {d.device}
                </Text>
                {d.steps.map((s, i) => (
                  <View key={s} style={styles.step}>
                    <View style={styles.stepNum}>
                      <Text variant="caption" color={colors.accent} style={{ fontFamily: fonts.bodyMedium }}>
                        {i + 1}
                      </Text>
                    </View>
                    <Text variant="bodySmall" color={colors.inkSoft} style={{ flex: 1 }}>
                      {s}
                    </Text>
                  </View>
                ))}
              </View>
            ))
          : null}
      </View>

      <View style={styles.urlBox}>
        <Text variant="caption" color={colors.inkMuted}>
          כתובת היומן (ליומנים אחרים, כמו Outlook)
        </Text>
        <Text variant="caption" selectable style={styles.url}>
          {url || (q.isError ? '' : '…')}
        </Text>
        {q.isError ? (
          <Text variant="caption" color={colors.danger}>
            {`לא הצלחנו לטעון את הכתובת: ${errorMessage(q.error)}`}
          </Text>
        ) : null}
      </View>
      <Text variant="caption" color={colors.inkMuted}>
        הכתובת פרטית. Google מרענן יומנים מנויים כל כמה שעות; Apple כל שעה.
      </Text>
      <Button
        label="יצירת כתובת חדשה"
        variant="ghost"
        size="sm"
        loading={rotate.isPending}
        onPress={async () => {
          if (await confirm('כתובת חדשה', 'הכתובת הקודמת תפסיק לעבוד, וצריך יהיה להוסיף את היומן מחדש.', 'יצירה')) {
            rotate.mutate(
              { path: '/api/vendors/me/calendar-token', method: 'POST' },
              { onSuccess: () => notify('נוצרה כתובת חדשה'), onError: (err) => notify('לא הצלחנו ליצור כתובת חדשה', errorMessage(err), 'error') },
            );
          }
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  google: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.accentSoft },
  apple: { gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.offWhite },
  boxHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepsToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: space.xs },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  stepNum: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentSoft },
  urlBox: { borderRadius: radius.md, gap: 4, padding: space.md, backgroundColor: colors.offWhite },
  url: { writingDirection: 'ltr', textAlign: 'left', color: colors.ink },
});
