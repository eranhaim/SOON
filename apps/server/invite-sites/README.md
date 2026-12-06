# Premium scroll-animation invitation sites

A paid product: a couple buys an animated, scroll-driven invitation website and sends the
link to guests. There are 4 templates. Each template is ONE self-contained HTML file:

```
apps/server/invite-sites/<templateId>/index.html
```

Template ids (fixed): `bloom`, `noir`, `mediterranean`, `editorial`.

## How a template is served

The API server (Fastify) serves `GET /s/:slug` (web Caddy proxies `/s/*` to the server):

| URL | Who | Data |
|---|---|---|
| `/s/<slug>` | anyone | the couple's live data, the template the couple bought; no purchase → redirect to `/i/<slug>` |
| `/s/<slug>?preview=<templateId>` | the couple only (session cookie) | the couple's data in any template, `mode: 'preview'` |
| `/s/demo/<templateId>` | anyone | built-in demo couple, `mode: 'demo'` (template gallery in the app) |

The server reads the template file and replaces the exact text
`/*__SOON_DATA__*/null` with a JSON object (with `<` escaped as `<`). So every template
must contain this line once, in an inline script before its own code:

```html
<script>window.__SOON__ = /*__SOON_DATA__*/null;</script>
```

When opened as a plain file (development), `window.__SOON__` is null: the template must then
use its own built-in sample data (same shape as below), so a designer can open it directly.

## Data shape (`window.__SOON__`)

```jsonc
{
  "mode": "live",               // "live" | "preview" | "demo"
  "slug": "noa-itay-1021",
  "partner1Name": "נועה",
  "partner2Name": "איתי",
  "weddingDate": "2027-06-17",  // ISO date or null
  "venueName": "גן האירועים 'השקמה'",   // or null
  "coverUrl": "https://…jpg",   // couple photo or null; the design must look complete without it
  "story": "נפגשנו ב…",          // free text (may contain line breaks) or null
  "details": {
    "schedule": [{ "time": "19:00", "label": "קבלת פנים" }, { "time": "20:30", "label": "חופה" }],
    "venueAddress": "דרך השקמה 4, רעננה",  // or null
    "dressCode": null, "parking": null, "shuttles": null,
    "kids": null, "food": null, "accessibility": null
  },
  "invitation": { "opening": "…", "body": "…", "closing": "…" },  // or null
  "rsvpEnabled": true,
  "giftsEnabled": true
}
```

Any text field can be null or long; Hebrew, right-to-left (`<html lang="he" dir="rtl">`).

## What every template must have

1. Sections, in a order that suits the design: hero (names + date), countdown to the date,
   the invitation text / story, schedule, venue (address + "Waze" and "Google Maps" buttons:
   `https://waze.com/ul?q=<address>&navigate=yes`, `https://www.google.com/maps/search/?api=1&query=<address>`),
   the details that are not null, RSVP form, gift button, closing.
2. RSVP form (only if `rsvpEnabled`): name (required), phone, attending (yes / no / maybe),
   party size 1–20, note. `POST /api/sites/<slug>/rsvp` with JSON
   `{ name, phone, attending, partySize, note }`. Show the server's `error` text on 4xx.
   In `demo` mode do not send; just show the thank-you state.
3. Gift button (only if `giftsEnabled`): link to `/i/<slug>` (the gift page). Hidden in demo.
4. "Add to calendar" link (Google Calendar URL built from the date and venue).
5. In `preview` mode, a small fixed ribbon "תצוגה מקדימה" (preview).
6. A tiny footer credit: "נוצר ב-SOON" linking to `https://lovesoon.online`.

## Technical rules

- Self-contained: inline CSS and JS, inline SVG art. External resources only:
  Google Fonts (Hebrew-capable families) and GSAP from
  `https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/gsap.min.js` (+ `ScrollTrigger.min.js`,
  and other free GSAP plugins from the same version if needed). No build step.
- Mobile first: most guests open the link from WhatsApp on a phone. Smooth at 60fps on a
  mid-range phone; animate transform/opacity; no layout thrash.
- `prefers-reduced-motion`: show everything without the scroll choreography.
- Never use user text as HTML (use `textContent`); build URLs with `encodeURIComponent`.
- Open Graph tags are added by the server; do not hard-code them.
- Target size: under 150 KB per file, without fonts and GSAP.
