# הגשה ל-App Store ול-Google Play

הקוד מוכן להגשה. מה שנשאר: חשבונות, תשלומים ופרטים שרק בעל האפליקציה יכול לתת.

## 1. מה צריך לקנות או לפתוח

| מה | עלות | למה |
|---|---|---|
| Apple Developer Program | 99$ לשנה | הגשה ל-App Store. עדיף כ"ארגון" (דורש מספר D-U-N-S, לוקח כמה ימים) |
| Google Play Console | 25$ חד פעמי | הגשה ל-Google Play. חשבון חדש של אדם פרטי חייב בדיקה סגורה של 12 בודקים במשך 14 יום לפני פרסום. חשבון ארגון פטור |
| Expo (expo.dev) | חינם | בונה את האפליקציה בענן ושולח לחנויות |

> שימו לב ל-Google Play: חשבון פרטי חדש = לפחות 14 יום של בדיקה סגורה. כדי לצאת עד סוף החודש, פתחו חשבון ארגון.

## 2. פרטים לחנויות

- מזהה האפליקציה (iOS ו-Android): `online.lovesoon.app`
- מדיניות פרטיות: https://lovesoon.online/privacy
- תנאי שימוש: https://lovesoon.online/terms
- מחיקת חשבון: https://lovesoon.online/delete-account
- קטגוריה: Lifestyle
- דירוג גיל: 4+ / Everyone (יש צ׳אט בין משתמשים)
- הצפנה: רק HTTPS רגיל (כבר מוגדר ב-app.json)

### תיאור קצר (עד 80 תווים)
SOON — כל מה שצריך לחתונה: ספקים, תכנון, מוזמנים וצ׳אט במקום אחד.

### תיאור מלא
SOON היא האפליקציה שמלווה אתכם מהיום שאמרתם "כן" ועד החתונה.

לזוגות:
• מוצאים ספקים לפי אזור, תקציב וסגנון, ורואים ביקורות של זוגות אמיתיים
• מדברים עם ספקים בצ׳אט, קובעים פגישות ומקבלים הצעות מחיר
• מנהלים תקציב, משימות ורשימת מוזמנים
• בונים אתר חתונה עם אישורי הגעה

לספקים:
• דף עסק מקצועי עם תמונות ומחירים
• כל הפניות, הלקוחות והפגישות במקום אחד
• חוזים עם חתימה דיגיטלית, הצעות מחיר וקבלות
• סנכרון עם יומן Google

### מילות מפתח (iOS, עד 100 תווים)
חתונה,ספקים,צלם,אולם,תכנון חתונה,מוזמנים,אישורי הגעה,תקציב,כלה,חתן

## 3. חשבון דמו לבודקים של Apple ו-Google

החשבונות כבר קיימים באתר החי (נוצרו ב-17.12.2026 עם נתוני הדמו המלאים: 25 ספקים, ביקורות, שיחות ולקוחות):

| חשבון | אימייל | סיסמה |
|---|---|---|
| זוג (נועה כהן, חתונה מלאה) | couple@demo.soon | demo1234 |
| ספק (צלם מאושר, עם תמונות, לקוחות ופגישות) | vendor@demo.soon | demo1234 |

את הפרטים כותבים בשדה "App Review Information" (Apple) ו-"App access" (Google).

- אם בודק מחק חשבון או שינה נתונים: אדמין → הגדרות → "שחזור נתוני דמו". כל חשבונות הדמו נוצרים מחדש.
- לפני הפרסום לציבור: ספקי הדמו מופיעים בחיפוש לכל המשתמשים. צריך להחליט אם להסתיר אותם ממשתמשים אמיתיים. את חשבונות הבודקים צריך להשאיר, כי כל עדכון של האפליקציה עובר בדיקה מחדש.
- הסיסמה demo1234 מופיעה בקוד הפתוח ב-GitHub. זה בסדר לתקופת הבדיקה, אבל לפני הפרסום לציבור כדאי להחליף אותה.

הערה לבודקים של Apple (להעתיק לשדה Notes, באנגלית):

> SOON is a wedding-planning app for couples and wedding vendors in Israel (Hebrew UI).
> User-generated content: chats, reviews, business pages, community profiles.
> Report: "דיווח" on every review, business page and community profile, and in the chat menu (⋯).
> Block: chat menu (⋯) → "חסימה". The other side can no longer write.
> Offensive words are filtered in reviews and profiles. Reports reach the team by email and are handled within 24 hours.
> Account deletion: Profile (couples) / Settings (vendors) → "מחיקת החשבון".
> Payments: no purchases inside the app.
> Sign in: choose "אני כלה / זוג" (couple) or "אני ספק" (vendor) → "המשך עם אימייל" → enter the e-mail and password above → "כניסה".

## 4. בנייה והגשה

מהתיקייה `apps/mobile`:

```sh
npx eas-cli@latest login
npx eas-cli@latest init              # מקשר את הפרויקט לחשבון Expo (פעם אחת)
npx eas-cli@latest build -p android --profile production
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios --latest
npx eas-cli@latest submit -p android --latest
```

- בבנייה הראשונה ל-iOS, EAS שואל על חשבון Apple ויוצר את התעודות לבד.
- ל-Android: את ההגשה הראשונה מעלים ידנית ב-Play Console (קובץ .aab מ-EAS). אחר כך `submit` עובד.
- לבדיקה על טלפון Android לפני ההגשה: `--profile preview` (קובץ APK).

## 5. צילומי מסך

- iPhone 6.9" (1320×2868) ו-6.5" (1284×2778): 3 עד 10 תמונות.
- Android: לפחות 2 תמונות, ותמונת "Feature graphic" בגודל 1024×500.
- מסכים מומלצים: חיפוש ספקים, דף ספק, צ׳אט, תקציב, אתר חתונה, ניהול לקוחות לספק.

## 6. החלטות בקוד שקשורות לחנויות

- **תשלומים**: באפליקציות של החנויות אין כפתורי תשלום (מנוי ספק, אתר פרימיום, מתנות לאורחים). התשלום נשאר באתר בלבד. הסיבה: Apple ו-Google דורשות את מערכת התשלום שלהן למוצרים דיגיטליים.
- **כניסה עם Google ב-iPhone**: מוסתרת עד שתהיה כניסה עם Apple (כלל 4.8 של Apple). כדי להפעיל: מפתחות Apple בשרת (`APPLE_CLIENT_ID`, `APPLE_CLIENT_SECRET`, `APPLE_APP_BUNDLE_IDENTIFIER=online.lovesoon.app`).
- **מחיקת חשבון**: בתוך האפליקציה (זוג: פרופיל; ספק: הגדרות). חובה בשתי החנויות.
- **דיווח וחסימה** (כלל 1.2 של Apple): דיווח על צ׳אט, ביקורת, עמוד עסק וזוג בקהילה; חסימת שיחה; סינון מילים פוגעניות. דיווח חדש נשלח במייל לכתובות ב-`ADMIN_EMAILS`, ומטופל במסך "דיווחים" בניהול (`/admin/reports`). **חובה לטפל תוך 24 שעות.**
- **הרשאות**: רק גישה לתמונות. מצלמה ומיקרופון חסומים.
- **אייקון**: זמני (SOON על רקע יין). להחליף בלוגו הסופי: `apps/mobile/assets/images/` (icon, android-icon-*, splash-icon).
