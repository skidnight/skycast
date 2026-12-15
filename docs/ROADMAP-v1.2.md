# SkyCast v1.2 roadmap: "the honest forecast"

Status: proposal, not started. Builds on roadmap-v1.1 (6 sources, NWS alerts,
saved places, Sources tab scoring, accuracy-weighted consensus).

## Why these three

Every weather app shows a forecast. Almost none show how sure they are or how
right they've been. v1.1 already computes both (per-day `confidence` in
`consensus.ts`, per-model error in `verification.ts`). v1.2 puts that front
and center:

1. Local accuracy scoreboard: proof we're right, for your spot.
2. Confidence-change alerts: tell me when an uncertain call firms up or flips.
3. Widgets: the forecast plus its confidence dot, without opening the app.

Suggested build order: Scoreboard (no native work, ships in Expo Go/web) ->
Widgets (first dev build) -> Alerts (needs the dev build and a small server).

---

## 1. Local accuracy scoreboard

User story: "SkyCast's high was within 2F at Indianapolis on 9 of the last 10
days." Shown on the Today screen and in detail on the Sources tab.

### What we measure
- The consensus itself, not just individual models. Today we score each model;
  the scoreboard scores what we actually showed the user.
- Daily high and low at 1-day lead (yesterday's forecast for today), and also
  3-day lead so we can say "even 3 days out we were within 3F".
- Precipitation hit rate: did we say wet (pop >= 40) and did it rain
  (obs precip >= 0.01 in)? Report hits, misses, false alarms.
- Window: last 10 and last 30 days.

### How
- Forecasts: Open-Meteo Previous Runs API (already used) has
  `temperature_2m_previous_dayN` and `precipitation_previous_dayN`
  (checked N=1..3 work). Rebuild the hourly consensus for each past day with
  the same `weightedMedian` + weights, then take daily max/min.
- Truth: NWS station obs (already in `verification.ts`). Extend to 30 days
  and add precip from `precipitationLastHour`. Outside the US fall back to the
  model-analysis truth and label it "estimated".
- New `src/scoreboard.ts`: `fetchScoreboard(place, units)` returns
  `{ days, within2: n, mae, precipHits, precipMisses, falseAlarms, truth }`.
- Cache results per place for 6 hours in AsyncStorage (one extra API call per
  place per refresh).

### UI
- Today screen: one line under the hero temp, e.g.
  "Within 2F on 9 of the last 10 days here" with a tap-through.
- Sources tab: 10/30-day chart of forecast vs actual high, consensus vs best
  single model, precip hit/miss row.
- Honest when bad: if we were off, say so ("Rough week: off 5F on average").

### Later (not v1.2)
- Public track record page per city. Needs a small backend that snapshots the
  consensus daily, since the Previous Runs API only covers individual models.

### Effort / risk
- About 2-3 days. No native changes, works in Expo Go and web.
- Risk: NWS station gaps. Require >= 7 scored days before showing the line.

---

## 2. Confidence-change alerts

User story: "Saturday rain is a coin flip, models split, should settle by
Friday." Then on Friday: "Saturday firmed up: rain likely after 2pm, 5 of 6
sources agree."

### Rules (per saved place, next 7 days)
Alert when, compared to the last check:
- Confidence moves low/medium -> high (the call firmed up), or
- The precipitation call flips (wet <-> dry) with at least medium confidence, or
- High temp consensus moves >= 6F for a day within 3 days.
Plus a plain-language "coin flip" note in the app (not a push) when a day is
low confidence with a precip split, including a "should settle by <day>"
estimate (rule of thumb: models usually converge about 2-3 days out).

Guardrails: max 1 push per place per day, quiet hours 10pm-7am, user opts in
per place, each alert type can be toggled.

### How
- Client side: `expo-notifications` for permissions/display and push token.
- Checking: iOS background tasks (`expo-background-task`) run whenever the OS
  decides, so they're too unreliable for timely alerts. Plan:
  - v1.2a: small server (cron every 3h) that runs the same consensus code for
    opted-in places and sends via the Expo Push Service. Store only
    push token + rounded lat/lon + prefs, no accounts.
  - Hosting: free tier (Cloudflare Worker cron + KV, or similar).
  - Fallback: background task on-device for people who don't want a server.
- Refactor `consensus.ts` / `sources.ts` into a shared package so app and
  server run identical logic.

### Needs
- Development build (Expo Go can't receive remote push on iOS).
- APNs key from the Apple developer account; FCM credentials for Android.
- Commercial Open-Meteo plan once distributed (server calls count too).

### Effort / risk
- About 4-6 days including server.
- Risk: alert fatigue. Start conservative, log how often each rule would fire
  for Indy over 2 weeks before turning pushes on.

---

## 3. Widgets

User story: glance at the home or lock screen and see today's high/low,
condition, rain chance and the confidence dot.

### Scope
- iOS: small (today: temp, icon, confidence dot), medium (today + next 3 days
  with dots), lock screen rectangular (temp + "rain 60%, models agree").
- Android: small and medium equivalents.
- Tapping opens the app on that day.
- Watch complication: later, needs a watchOS target.

### How
- `expo-widgets` (SDK 58, recommended ~58.0.33): widgets in TypeScript with
  Expo UI (SwiftUI on iOS, Jetpack Compose on Android), no hand-written native
  code. Android is opt-in via the `enableAndroid` plugin option.
- Widget code runs in an isolated runtime with no fetching, so the app writes
  a precomputed timeline (next ~12h + 3 days) whenever it refreshes, and the
  background task refreshes it opportunistically.
- Config via `app.json` plugin, no edits to `ios/` or `android/` by hand.

### Needs
- Development build (not available in Expo Go). Free Apple team works for
  testing; App Groups for sharing data may need the paid/work account.

### Effort / risk
- About 3-4 days.
- Risk: stale data if the app isn't opened. Show "updated 3h ago" and dim the
  confidence dot when older than 6h.

---

## Out of scope for v1.2 (from the same brainstorm)

Next-hour rain alerts (radar + models agree), Plan mode (event/route go/no-go),
personal thresholds, "why do models disagree" AI explainer, Pro tier (model
maps, forecast replay, CSV export).

## Open questions for Ethan
- OK to run a small free-tier server for alerts, or keep everything on-device?
- Use the work Apple developer account for the dev build/APNs now?
- Should the scoreboard be visible to everyone or behind a "Details" tap?
