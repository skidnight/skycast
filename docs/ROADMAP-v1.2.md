# SkyCast v1.2 roadmap: "the honest forecast"

Status: 1. Scoreboard built (src/scoreboard.ts), now behind a "Details" tap. 3. Widgets
started (src/widgets/, src/widgetData.ts, src/backgroundRefresh.ts; needs a dev build to
try). 2. Alerts redesigned: no server/FCM, on-device only (see below), not built yet.
Builds on roadmap-v1.1 (6 sources, NWS alerts,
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
Widgets (first dev build) -> Alerts (same dev build, same background task).

Cost rule (Ethan, Dec 18): nothing that costs extra to run. All data refreshes
only on app load or OS background refresh. No server, no FCM/APNs push, no
Firebase Blaze plan.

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
- Built: truth in the US is the nearest NWS station's official daily max/min/
  precip via Iowa Environmental Mesonet daily summaries (cleaner than paging
  30 days of raw NWS obs). Rain call proxy: share of weighted models with
  >= 0.01 in, wet at >= 40%. Note: highs built from hourly values run ~1-1.5F
  cool vs the station's true peak; that's also how the app's highs are made,
  so it's a real (fixable) bias, not a scoring bug.
- Peak correction (done): per place and lead, learn the mean miss (obs - forecast,
  clipped to +-8F, capped at +-3F) over the last 21 scored days and add it to the
  hourly-built sources' highs/lows (Open-Meteo models + MET Norway; NWS/Pirate/
  Tomorrow publish true max/min and are untouched). Scored walk-forward so the
  grades aren't a hindsight fit. KIND, Dec 16, unweighted: last-10-day 1-day highs
  bias -1.4F -> +0.1F, within 2F 4/10 -> 7/10, MAE 2.45 -> 2.18F; lows' warm
  bias shrinks too (+2.9 -> +2.0F).

### UI
- Decided (Dec 18): behind a Details tap. The Today screen shows only
  "Track record · Details ›" (no numbers); it opens the Sources tab with the
  scoreboard card expanded. On Sources the card is collapsed by default.
- Sources tab: 10/30-day chart of forecast vs actual high, consensus vs best
  single model, precip hit/miss row.
- Honest when bad: if we were off, say so ("Rough week: off 5F on average").

### Later (not v1.2)
- Public track record page per city. Needs a small backend that snapshots the
  consensus daily, since the Previous Runs API only covers individual models.
  Parked: it needs a server, which we've ruled out on cost.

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

### How (revised Dec 18: on-device, no server, no FCM)
The earlier plan (Firebase Cloud Functions every 3h + Firestore + FCM/Expo push)
is dropped: it needed the Blaze plan with a card on file and APNs/FCM setup,
for alerts that only need to be "reasonably fresh", not real-time.

- Checks run in two places only:
  1. App load / foreground: after the forecast loads, compare with the last-seen
     consensus per opted-in place and show what changed in-app.
  2. Background refresh: the same `skycast-refresh` task that feeds the widgets
     (expo-background-task: BGTaskScheduler on iOS, WorkManager on Android)
     re-runs the consensus and fires a LOCAL notification via
     `expo-notifications` (`scheduleNotificationAsync`, immediate trigger) if a
     rule trips.
- Store last-seen consensus state per place in AsyncStorage. No accounts, no
  tokens leave the device.
- Trade-off we accept: iOS decides when background tasks run (often a few times
  a day, more overnight/on charger), so an alert can lag by hours. Rules are
  about multi-day calls firming up, so that's fine. The OS also batches the
  forecast fetch with the widget refresh, so alerts add zero extra API calls.
- Cost: $0. No Firebase project needed for v1.2.
- If we ever need timely pushes, revisit then (Cloudflare Worker cron is the
  cheapest option); not planned.

### Needs
- Development build (background tasks + notifications).
- No APNs key or FCM credentials (local notifications only). Still use our own
  Apple developer account, NOT Ethan's work account, for builds/TestFlight.
- Commercial Open-Meteo plan once distributed.

### Effort / risk
- About 2-3 days (no server).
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
  background task refreshes it opportunistically. No push-driven widget
  updates (cost rule above).
- Built (Dec 18):
  - `src/widgets/Forecast.ios.tsx`: one widget kind `SkyCastForecast`,
    systemSmall / systemMedium / accessoryRectangular / accessoryInline /
    accessoryCircular. Tap opens `skycast://day/<date>`.
  - `src/widgets/Forecast.android.tsx`: single snapshot (Android has no
    timelines), today + next 3 days.
  - `src/widgetData.ts`: builds 13 hourly timeline entries from the same
    weighted, peak-corrected consensus the app shows; entries 6h+ past the
    fetch are marked stale (dimmed dots). Saves the place/unit/weights/peak
    correction so the background task can rebuild without extra calls.
  - `src/backgroundRefresh.ts`: `skycast-refresh` task, minimumInterval 60 min
    (OS decides actual timing). Defined from index.ts.
  - App handles `skycast://day/YYYY-MM-DD` and jumps to that day.
- To try: `npx expo prebuild --clean` then `npx expo run:ios` / `run:android`
  (dev build). App Group `group.com.ethantyink.skycast` is generated by the
  plugin; on a device it needs our own paid team (not the work account).
- TODO: on-device check of layouts (only typechecked + bundled so far), test
  the task with `triggerTaskWorkerForTestingAsync`.
- Config via `app.json` plugin, no edits to `ios/` or `android/` by hand.

### Needs
- Development build (not available in Expo Go). Free Apple team works for
  testing; App Groups for sharing data may need the paid account (our own,
  not the work account).

### Effort / risk
- About 3-4 days.
- Risk: stale data if the app isn't opened. Show "updated 3h ago" and dim the
  confidence dot when older than 6h.

---

## Out of scope for v1.2 (from the same brainstorm)

Next-hour rain alerts (radar + models agree), Plan mode (event/route go/no-go),
personal thresholds, "why do models disagree" AI explainer, model maps,
forecast replay, CSV export (all free: no Pro tier, the app has a tip jar instead).

## Open questions for Ethan
- Server: decided Dec 18, none. Refresh only on app load / background refresh
  (supersedes the Firebase plan).
- Apple account: decided, do NOT use the work account; wait for our own
  developer account before APNs/TestFlight/App Store setup.
- Scoreboard: decided, behind a "Details" tap.
