# SkyCast: getting it onto phones and into the stores

## Where things stand (Dec 29, 2026)

- Bundle ID / package: `com.ethantyink.skycast` (set in app.json). This is the
  final ID; it can't be changed after the first store upload.
- Apple account: Ethan's own personal Apple Developer Program membership.
  Enrollment is pending; team ID TBD (fill it in below once Apple approves).
  Until then, use the free Personal Team (Stage 1).
- Native projects generated with `npx expo prebuild` (ios/ and android/ are
  generated, gitignored, never hand-edited; regenerate with `--clean`).
- Release builds embed the JS bundle, so installed apps run standalone with no
  dev server or home network needed. All data sources are called straight from
  the phone; there is no SkyCast server. No API keys are needed for the free,
  non-commercial setup (see "Before commercial launch" for the paid key).

## Stage 1: local installs (now, free)

### Android (no account needed)
    cd android && JAVA_HOME=$(/usr/libexec/java_home -v 21) ./gradlew assembleRelease
    -> android/app/build/outputs/apk/release/app-release.apk
Signed with the debug keystore, fine for sideloading. On the phone: open the
APK, allow "Install unknown apps" for whatever opened it, install.
Or over USB: `adb install -r app-release.apk`.

### iPhone (free Personal Team)
    cd ios && xcodebuild -workspace SkyCast.xcworkspace -scheme SkyCast \
      -configuration Release -destination 'generic/platform=iOS' \
      -archivePath build/SkyCast.xcarchive archive \
      DEVELOPMENT_TEAM=2BXLAC6YZ9 -allowProvisioningUpdates
    xcrun devicectl device install app --device <UDID> \
      build/SkyCast.xcarchive/Products/Applications/SkyCast.app
Limits of the free team: the iPhone must be plugged in (or on the same Wi-Fi
with network pairing) to install, the build expires after 7 days (just
reinstall), max 3 sideloaded apps. First launch: Settings > General > VPN &
Device Management > trust the developer, and Developer Mode must be on.

## Stage 2: Ethan's personal Apple Developer account (pending, team ID: TBD)

1. When enrollment completes, record the team ID here. For local archives, swap
   `DEVELOPMENT_TEAM=2BXLAC6YZ9` for the new team ID; with EAS, sign in with
   Ethan's personal Apple ID and let EAS manage certificates and profiles
   (`npx eas-cli@latest credentials`). Builds then last a year instead of 7 days.
2. App Store Connect: create the app with bundle ID `com.ethantyink.skycast`
   (EAS registers the ID and syncs capabilities such as App Groups for the
   widgets on the first build).
3. TestFlight: `npx eas-cli@latest build -p ios --profile production`, then
   `npx eas-cli@latest submit -p ios`. Internal testers (up to 100) get it with
   no review; external testers need a light beta review.
4. Android: create a Play Console app for `com.ethantyink.skycast`, let EAS
   manage the upload keystore, `npx eas-cli@latest build -p android --profile production`
   (makes an .aab), `npx eas-cli@latest submit -p android`. Use the Internal
   testing track first. New personal Play accounts need 12 testers for 14 days
   before production; an organization account (VectorForge, LLC, needs a D-U-N-S
   number) skips that.

## Store submission checklist

- [ ] Apple Developer enrollment done; team ID recorded above
- [ ] Privacy policy live at https://privacy.vectorforgehq.app/skycast and
      linked in both store listings (the app's About screen already links it).
      Note: on Dec 29, 2026 that hostname did not resolve yet.
- [ ] Support contact: Ethan@vectorforgehq.app (shown in the About screen; also
      needed for the App Store support URL/email and the Play contact email)
- [ ] App Store "App Privacy" answers. SkyCast has no backend, account,
      analytics or ads, and keeps saved places/prefs only on the device. The
      device's coordinates are sent to the weather providers (Open-Meteo, NWS,
      MET Norway, IEM, RainViewer) to fetch the forecast. Recommended answer:
      Location (precise and coarse), used for App Functionality, not linked to
      the user's identity, not used for tracking. ("Data Not Collected" might be
      defensible since providers only serve the request in real time, but the
      answer above is the safer one.)
- [ ] Google Play Data safety: same facts. Location shared with service
      providers for app functionality, processed ephemerally, encrypted in
      transit (all HTTPS), no account so no deletion-request flow.
- [ ] Attribution: in-app About & data sources screen (footer link on the
      forecast screens; `src/AboutScreen.tsx`, credits in `src/appInfo.ts`),
      "Weather data by Open-Meteo.com" next to the forecast, and on-map Esri /
      RainViewer / IEM credits on the radar. Re-check whenever a source changes.
- [ ] Tip jar instead of a paywall (decided Dec 30, 2026): the app is free,
      with no ads, no subscription and no perks for tipping. The tip page
      (planned: buymeacoffee.com/vectorforgehq, in VectorForge LLC's name) goes
      in `TIP_JAR_URL` in `src/appInfo.ts` (the About screen hides the row
      while it's null) and in `.github/FUNDING.yml` (GitHub only reads that
      from the default branch). The link shows on web and Android. iOS hides
      it, because outside the US storefront Apple only allows tips to the
      developer through In-App Purchase (guidelines 3.1.1 / 3.1.1(a)). Once
      VectorForge's Apple developer account exists, add consumable IAP tip
      products (Apple keeps 15% under the Small Business Program; needs the
      Paid Apps agreement, banking and tax) or a US-storefront-only link.
- [ ] Screenshots: iPhone 6.9" set, plus an iPad 13" set because app.json has
      `supportsTablet: true` (or turn that off). Play: phone screenshots,
      512x512 icon, 1024x500 feature graphic.
- [ ] Icons, splash, age rating questionnaire, export compliance
      (`ITSAppUsesNonExemptEncryption: false` is already set)
- [ ] Review the location permission text in app.json (`locationWhenInUsePermission`)
- [x] Permissions trimmed to what the app uses (checked with a throwaway prebuild
      plus Gradle's merged release manifest). Location is foreground only: the app
      asks once via `requestForegroundPermissionsAsync`; widgets never request
      location (they show the place the app last wrote), and the background task
      reuses those saved coordinates.
      - iOS Info.plist: only `NSLocationWhenInUseUsageDescription`. No Always/
        background location, no `NSMotionUsageDescription` (expo-location's
        motion code is compiled out via `motionUsagePermission: false`), no
        temporary full-accuracy purpose string, no `aps-environment` or
        `remote-notification` (local notifications only). Background modes:
        `fetch`, `processing` (expo-background-task). `NSSupportsLiveActivities`
        is always set by expo-widgets; it isn't a permission.
      - Android merged manifest: ACCESS_COARSE/FINE_LOCATION, INTERNET,
        POST_NOTIFICATIONS, VIBRATE, plus RECEIVE_BOOT_COMPLETED, WAKE_LOCK,
        ACCESS_NETWORK_STATE, FOREGROUND_SERVICE from WorkManager (background
        refresh). `android.blockedPermissions` removes background location,
        activity recognition, location foreground service, overlay, storage,
        FCM push receive, install referrer, and ShortcutBadger's launcher-badge
        permissions (SkyCast never sets a badge). Adding badges, push or another
        location mode later means unblocking the matching entries.
- [ ] OTA updates: `npx eas-cli@latest update` for JS-only fixes between store
      releases

## Before commercial launch: data licensing

SkyCast is free with an optional tip jar (no subscription, paid app or ads), so
the free tiers below mostly still apply. Re-check them if that ever changes.

- Open-Meteo: the free API is non-commercial only, but its terms allow
  voluntary donations, including a tip jar, so the tip-jar model can stay on
  the free hosts within the fair-use limit (under ~10k calls/day; limits apply
  per IP and per app, and they can block an app without notice). Native
  requests identify SkyCast with a contact email in the User-Agent, and the app
  falls back to NWS / MET Norway with a cooldown if Open-Meteo refuses
  (`src/openMeteoGate.ts`). If we outgrow the free tier, "API Standard" (~$29/mo,
  1M calls/month) is enough now: the track record, peak correction and model
  weighting are built on the device from saved forecast snapshots
  (`src/trackRecord/`), so the Previous Model Runs API (not in Standard; needs
  "API Professional", ~$99/mo, checked Dec 29, 2026) is optional. Build with
  `EXPO_PUBLIC_OPEN_METEO_API_KEY=<key>` (an EAS environment variable for app
  builds; the shell or `.env.local` for the web build). With the key set, every
  Open-Meteo call goes to `customer-api` / `customer-geocoding-api` (and
  `customer-previous-runs-api` if enabled) `.open-meteo.com` with `&apikey=`,
  and the Previous Runs backfill is off unless
  `EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS=1` (only set that on Professional or
  higher). Without a key, the app uses the free hosts and the backfill.
  Trade-off on Standard: each install's track record starts empty and fills in
  one day at a time (grades after 7 graded days, model weighting after ~3 days
  of saved forecasts; peak correction starts with the grades).
  The key ships inside the app bundle (no backend by design), so watch usage in
  the Open-Meteo dashboard and rotate the key if it's abused. CC BY 4.0
  attribution is still required (done).
- Open-Meteo call budget: calls are counted as variables x models / 10, times
  days / 14 when longer than 2 weeks (pricing-page calculator). The forecast
  fetch is 9 variables x 4 models = 3.6 calls; the estimated-truth request
  outside the US is 1-3 calls per place per 6 h. The background refresh asks
  for hourly runs, so one Android device refreshing hourly is ~86 calls/day
  (~2,600/month): Standard's 1M/month covers only a few hundred such devices.
  Before launch, lengthen the background interval and/or trim forecast
  variables, or budget for Professional (5M/month).
- RainViewer (radar outside the US): the free API is for personal and
  educational use only. Get commercial terms from RainViewer before launch, or
  switch or drop non-US radar. Their "Weather data by RainViewer" credit is on
  the map.
- Esri basemap: the radar pulls `server.arcgisonline.com` Canvas tiles with no
  key. For commercial use, get an ArcGIS Location Platform account and API key
  and use Esri's basemap tile service under its terms, or switch basemap
  providers. "Powered by Esri" and the basemap data providers are shown on the
  map, as Esri requires.
- MET Norway: CC BY 4.0 / NLOD, and commercial use is allowed. But its terms require an
  identifying User-Agent (app name + contact; native requests now send it) and
  ask high-traffic mobile apps to go through a caching proxy. They also don't
  want requests from apps running in the background, so the background refresh
  never calls MET Norway. Revisit (or drop the source) if traffic grows.
- NWS (api.weather.gov) and the Iowa Environmental Mesonet: public domain and
  free, with no SLA. Don't imply NWS endorsement (the About screen says it isn't endorsed). NWS
  also asks clients to send a User-Agent with contact info.
- Pirate Weather / Tomorrow.io: off unless their keys are set. Check their
  commercial terms before shipping a paid build with those keys.

## Web (Cloudflare Pages)

- `npm run deploy:web` builds `dist-web/` and deploys to the Pages project
  named `skycast` in Ethan's Cloudflare account. That project's pages.dev
  subdomain is `skycast-3ay.pages.dev` (the bare `skycast.pages.dev` belongs to
  someone else) and its custom domain is `skycast.vectorforgehq.app`. Checked
  with `npx wrangler pages project list` on Dec 29, 2026: `--project-name
  skycast` and `name = "skycast"` in wrangler.toml are correct. Don't rename
  them to `skycast-3ay`; that's only the subdomain.

## Rough cost to run

Apple Developer Program $99/yr (Ethan's personal account), Google Play $25 once,
Open-Meteo free (API Standard ~$29/mo, 1M calls, only if we outgrow the free
tier; Professional ~$99/mo for the optional Previous Runs backfill or more
calls), Buy Me a Coffee (5% of tips plus Stripe fees), RainViewer
commercial terms (quote), Esri basemap (ArcGIS Location Platform has a free
monthly allowance, then pay as you go). All
prices in USD.
