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
- **Verification**: each model's next-day hourly temperature forecasts over the past 7 days are scored against the nearest NWS station's observations (blended model analysis outside the US). More accurate models get more weight in the consensus; toggle it off in the Sources tab.
- **Saved locations**: star a place to pin it; last place, units and weighting choice persist between launches.
- City search, current-location support, and a °F / °C toggle.

## Data sources

All free and keyless:

| Source | Used for |
| --- | --- |
| [Open-Meteo](https://open-meteo.com/) multi-model API (ECMWF IFS, GFS, ICON, GEM) | Daily + hourly forecasts, 10 days |
| [NWS api.weather.gov](https://www.weather.gov/documentation/services-web-api) | Official US forecast + narrative |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | US NEXRAD radar tiles |
| [RainViewer](https://www.rainviewer.com/api.html) | Radar outside the US |
| [MET Norway](https://api.met.no/) Locationforecast | Extra global model source |
| Open-Meteo Previous Runs API + NWS station observations | Model verification |
| NWS `/alerts/active` | Severe weather alerts |
| Open-Meteo geocoding | City search |

Optional keyed sources (enabled when the key is set, e.g. in `.env.local`):

| Env var | Source |
| --- | --- |
| `EXPO_PUBLIC_PIRATE_WEATHER_KEY` | [Pirate Weather](https://pirateweather.net/) |
| `EXPO_PUBLIC_TOMORROW_KEY` | [Tomorrow.io](https://www.tomorrow.io/weather-api/) |

Please respect each provider's terms of use and rate limits.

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
npx expo export --platform web   # output in dist/
```

Native builds use EAS; see [DISTRIBUTION.md](DISTRIBUTION.md).

## Project layout

```
App.tsx              UI: tabs, daily / 10-day / sources views
src/sources.ts       Fetchers: Open-Meteo models, NWS, MET Norway, optional keyed APIs, alerts
src/consensus.ts     Merges sources into a (weighted) consensus forecast + confidence score
src/verification.ts  Scores models against recent observations -> consensus weights
src/storage.ts       Saved locations + preferences (AsyncStorage)
src/Radar.tsx        Leaflet radar (WebView on native, iframe on web)
src/weatherCodes.ts  WMO weather code -> label / icon mapping
```

## Roadmap

Next up is v1.2, "the honest forecast" (details in [docs/ROADMAP-v1.2.md](docs/ROADMAP-v1.2.md)):

- Local accuracy scoreboard: how often our consensus was right for your spot (temperature and precipitation)
- Confidence-change alerts: push when an uncertain day firms up or the rain call flips
- Home-screen and lock-screen widgets with the confidence dot (via `expo-widgets`, needs a development build)

Suggestions and pull requests are welcome.

## License

SkyCast is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You're free to use, modify and share it for personal, educational, research and other **non-commercial** purposes. Commercial use is not permitted without separate permission from the author.
