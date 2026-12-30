# SkyCast

**One forecast, six sources.** SkyCast pulls forecasts from ECMWF, GFS, ICON, GEM, MET Norway and the US National Weather Service, combines them into a single consensus forecast, and tells you how confident you can be in it, based on how closely the models agree.

Built with Expo / React Native. Runs on iOS, Android and the web. No API keys required.

<p align="center">
  <img src="docs/screenshots/daily.png" width="200" alt="Daily view" />
  <img src="docs/screenshots/10day.png" width="200" alt="10-day view" />
  <img src="docs/screenshots/radar.png" width="200" alt="Radar view" />
  <img src="docs/screenshots/sources.png" width="200" alt="Sources view" />
</p>

## Features

- **Consensus forecast**: high/low is the median across sources, precipitation chance is the mean, and the condition is a majority vote.
- **Confidence rating**: high / medium / low, based on the spread of model highs and whether the sources agree on precipitation.
- **Daily view**: hour-by-hour strip with the model range for each hour, a per-source table, and the official NWS narrative (US).
- **10-day view**: range bars with a yellow band showing model disagreement, plus a confidence dot per day.
- **Radar**: animated, scrubbable radar on a Leaflet map. In the US it uses NEXRAD composite reflectivity with classic NWS dBZ colors and a legend (past hour in 5-minute frames); elsewhere it falls back to RainViewer.
- **Sources view**: model-by-model grid so you can see exactly who said what.
- **Severe weather alerts**: active NWS watches/warnings/advisories for the location, color-coded by severity, tap for details (US).
- **Accuracy scorecard**: a "track record" card that grades the forecast SkyCast actually showed against what really happened at your spot over the last 10 or 30 days (see [below](#accuracy-scorecard)).
- **Peak correction**: highs and lows built from hourly model data are nudged by a per-place bias the scorecard learns, so they match what a real thermometer records.
- **Verification**: each model's next-day hourly temperature forecasts over the past 7 days are scored against the nearest NWS station's observations (blended model analysis outside the US). More accurate models get more weight in the consensus; toggle it off in the Sources tab.
- **Saved locations**: star a place to pin it; last place, units and weighting choice persist between launches.
- City search, current-location support, and a °F / °C toggle.
- **Widgets (in progress)**: home-screen widgets with the forecast and confidence dot via `expo-widgets`, refreshed on-device in the background. Needs a development build (not Expo Go).

## Accuracy scorecard

Most weather apps never tell you how often they were wrong. SkyCast does. The scorecard ("Our track record here") answers one question: **how close was the forecast we showed you to what actually happened, at this location?**

Where to find it: on the Today screen, tap **🎯 Track record · Details ›** (it appears once there's enough history). That opens the Sources tab with the scorecard expanded. On the Sources tab it starts collapsed; tap **Details ›** to open it. Switch between the last **10 days** and **30 days** with the pills at the top.

### What gets graded

- **The consensus, not a single model.** Whenever the app fetches a forecast it saves, on the device, what each model says about tomorrow and three days out (each model's hourly temps and daily precip; once per place per day, the first fetch of the day wins). Once a day is over, SkyCast rebuilds its own weighted-median consensus from those saved forecasts (same weights the app uses) and takes the day's high and low, so the grade reflects the blended forecast you would have seen.
- **Built on your device, one day at a time.** There's no server, so the track record starts empty: the card says "Building your track record here: N of 7 days so far" until 7 days are graded. Days nobody checked the weather for a place (and the OS didn't run the background refresh) have no saved forecast and are skipped. Snapshots are kept for 45 days and at most 12 places (saved places last to go), well under 1 MB.
- **Optional Previous Runs backfill.** Open-Meteo's Previous Runs API can reconstruct the last 31 days at once, but it isn't in the commercial Standard plan. It's used only when `src/trackRecord/plan.ts` allows it: by default only without an API key (free, non-commercial hosts), or with `EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS=1` when the paid plan includes it. `=0` forces the on-device path (handy for testing what Standard users see). Grading is identical either way (`computeScoreboard`).
- **The truth.** In the US, the nearest NWS (ASOS/AWOS) station's official daily max, min and rainfall, via the Iowa Environmental Mesonet daily summaries. Outside the US there's no station feed, so the truth is the average of the models' own analyses, and the card labels it "estimated".
- Only completed days count (today is skipped), and nothing is shown until there are at least 7 scored days.

### What the card shows

- **Headline**: "Highs within 2°F on 7 of 10 days" (1°C in Celsius). If it's been a bad stretch (highs off by 4°F / 2°C or more on average) it says so plainly: "Rough stretch: highs off 5°F on average."
- **1 day out / 3 days out**: how many days the high landed within the tolerance, plus the average error (±) for highs and lows at each lead time.
- **Rain call**: SkyCast "calls it wet" when at least 40% of the (weighted) models forecast 0.01 in / 0.25 mm or more that day, the same rule as the app's 40% precip threshold. The card counts days it got right, rain it caught, rain it missed and false alarms.
- **vs models**: the consensus's average high error next to the best single model's, so you can see whether blending actually beat the best individual model.
- **Chart**: forecast high 1 day out (blue dot) vs the actual high (white dot) for each day. The line between them is green when it was within tolerance and red when it wasn't. The small bar under each day is the rain call: caught, missed, false alarm, or correctly dry.
- **Peak correction note**: how much highs and lows are being nudged at this place, and how the uncorrected forecast would have scored.

### Peak correction

Highs built from hourly model temperatures tend to miss the true afternoon peak, and lows miss the true overnight minimum, which a station's max/min thermometer catches. So raw highs run a little cool and lows a little warm. For each place and lead time SkyCast learns the average miss over the last 21 scored days (needs at least 7; single-day busts are clipped at ±8°F and the total shift is capped at ±3°F) and adds it back to the hourly-built sources (Open-Meteo models and MET Norway). NWS, Pirate Weather and Tomorrow.io publish true max/min values and are left alone.

The scorecard applies this **walk-forward**: each day is corrected using only the days before it, so the grades show what the corrected forecast would really have scored, not a hindsight fit.

### Cost and caching

Everything runs on-device; there's no SkyCast server. Grades are cached per place for 6 hours (and recomputed when another day completes). On-device grading calls IEM in the US, or one Open-Meteo Forecast API request with `past_days` elsewhere (for the estimated truth); no Previous Runs call unless the backfill is allowed. Logic lives in `src/trackRecord/` (snapshots, plan gate, device grading) and `src/scoreboard.ts` (grading, peak correction).

## Data sources

All free and keyless:

| Source | Used for |
| --- | --- |
| [Open-Meteo](https://open-meteo.com/) multi-model API (ECMWF IFS, GFS, ICON, GEM) | Daily + hourly forecasts, 10 days |
| [NWS api.weather.gov](https://www.weather.gov/documentation/services-web-api) | Official US forecast + narrative |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | US NEXRAD radar tiles |
| [RainViewer](https://www.rainviewer.com/api.html) | Radar outside the US |
| [MET Norway](https://api.met.no/) Locationforecast | Extra global model source |
| Forecasts saved on the device (or the Open-Meteo Previous Runs API when allowed) + NWS station observations | Model verification |
| NWS `/alerts/active` | Severe weather alerts |
| Open-Meteo geocoding | City search |

Optional keyed sources (enabled when the key is set, e.g. in `.env.local`):

| Env var | Source |
| --- | --- |
| `EXPO_PUBLIC_PIRATE_WEATHER_KEY` | [Pirate Weather](https://pirateweather.net/) |
| `EXPO_PUBLIC_TOMORROW_KEY` | [Tomorrow.io](https://www.tomorrow.io/weather-api/) |
| `EXPO_PUBLIC_OPEN_METEO_API_KEY` | Open-Meteo commercial plan: every Open-Meteo call (forecast, Previous Runs, geocoding) switches to the `customer-` hosts with `&apikey=`. Unset = free non-commercial hosts. |
| `EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS` | Previous Runs backfill for the track record and model weighting. Unset = only without a key; `1` = the paid plan includes it (Professional+); `0` = never (on-device only). |

Please respect each provider's terms of use and rate limits.

**Identification and the Open-Meteo fallback.** Every native request sends `User-Agent: SkyCast/<version> (+https://skycast.vectorforgehq.app; Ethan@vectorforgehq.app)` (`src/userAgent.ts`; the web build leaves the browser's own UA alone). If Open-Meteo refuses (429 rate/daily limit, 403 blocked, or another 4xx refusal) or keeps failing, the app still shows a forecast built from NWS, MET Norway and any keyed sources, with a one-line notice. After a refusal it stops calling Open-Meteo for a cooldown stored on the device (until the next UTC day for the daily limit, about an hour otherwise; timeouts and network errors don't start one), and city search falls back to the device geocoder on iOS/Android. The background refresh never calls MET Norway (its terms) and falls back to NWS only. See `src/openMeteoGate.ts` and `fetchForecast()` in `src/sources.ts`.

Credits and licences for every service the app calls are listed in the in-app **About & data sources** screen (footer link; `src/appInfo.ts`). The radar map shows its Esri / RainViewer / IEM credits on the map.

## Getting started

Requires a current Node.js LTS release.

```bash
git clone https://github.com/skidnight/skycast.git
cd skycast
npm install
npx expo start
```

Then press `i` (iOS simulator), `a` (Android emulator) or `w` (web), or scan the QR code with Expo Go on your phone.

Build a static web version:

```bash
npm run build:web    # output in dist-web/
npm run deploy:web   # build + deploy to Cloudflare Pages (needs wrangler login)
```

Native builds use EAS; see [DISTRIBUTION.md](DISTRIBUTION.md).

## Project layout

```
App.tsx              UI: tabs, daily / 10-day / sources views
src/sources.ts       Fetchers: Open-Meteo models, NWS, MET Norway, optional keyed APIs, alerts
src/consensus.ts     Merges sources into a (weighted) consensus forecast + confidence score
src/verification.ts  Scores models against recent observations -> consensus weights
src/scoreboard.ts    Accuracy scorecard + per-place peak correction
src/trackRecord/     On-device forecast snapshots, Previous Runs gate, device-built track record
src/widgets/         Home-screen widgets (expo-widgets)
src/widgetData.ts    Data snapshot shared with the widgets
src/backgroundRefresh.ts  On-device background refresh for widgets
src/storage.ts       Saved locations + preferences (AsyncStorage)
src/Radar.tsx        Leaflet radar (WebView on native, iframe on web)
src/weatherCodes.ts  WMO weather code -> label / icon mapping
src/reconcile.ts     Keeps displayed numbers consistent (invariant check, hourly-strip caption)
src/SourceTable.tsx  Per-source table (peak-corrected rows, raw on tap)
src/AboutScreen.tsx  About & data sources (credits, privacy, support); data in src/appInfo.ts
src/__tests__/       Jest unit tests (npm test), fixtures in src/__fixtures__/
```

## Roadmap

v1.2, "the honest forecast" (details in [docs/ROADMAP-v1.2.md](docs/ROADMAP-v1.2.md)):

- [x] Local accuracy scorecard (temperature and precipitation) with per-place peak correction
- [ ] Home-screen and lock-screen widgets with the confidence dot (started; via `expo-widgets`, needs a development build)
- [ ] Confidence-change alerts: notify when an uncertain day firms up or the rain call flips (redesigned to run on-device, no server)

Suggestions and pull requests are welcome.

## Support

SkyCast is free, with no ads and no subscription. If it's useful to you, you can leave a tip at [buymeacoffee.com/vectorforgehq](https://buymeacoffee.com/vectorforgehq). Tips don't unlock anything. The app shows the same link on its About screen (web and Android; iOS waits for In-App Purchase tips, see DISTRIBUTION.md).

## License

SkyCast is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You're free to use, modify and share it for personal, educational, research and other **non-commercial** purposes. Commercial use is not permitted without separate permission from the author.
