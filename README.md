SkyCast - multi-source weather (Expo / React Native: iOS, Android, web)

Run:   npm install && npx expo start   (press i / a / w, or scan the QR with Expo Go)
Web:   npx expo export --platform web  -> dist/

Sources (all free, no API keys):
  Open-Meteo multi-model: ECMWF IFS, GFS, ICON, GEM (daily + hourly, 10 days)
  NWS api.weather.gov (US only; official forecast + narrative)
  Radar on a Leaflet map (WebView on native, iframe on web):
    US: NEXRAD composite reflectivity via Iowa Environmental Mesonet tiles, classic NWS dBZ colors + legend, past hour in 5-min frames
    elsewhere: RainViewer (free tier since 2026 = Universal Blue only, zoom 7, no nowcast)
  Open-Meteo geocoding for city search; expo-location for current position

Correlation (src/consensus.ts):
  hi/lo = median across sources, precip chance = mean, condition = majority vote by category
  confidence = spread of model highs + whether sources agree on precip (high/medium/low)

Screens: Daily (hourly strip w/ model range, per-source table, NWS text), 10-Day (range bars,
yellow band = model spread, confidence dot), Radar (animated, scrubbable), Sources (model-by-model grid).

Ideas next: Pirate Weather / Tomorrow.io / MET Norway (need keys or UA), severe alerts (NWS /alerts),
saved locations, widgets, verification (score each model vs observed to weight the consensus).
