# SkyCast: getting it onto phones and into the stores

## Where things stand (Dec 14, 2026)

- Bundle ID / package: `com.ethantyink.skycast` (set in app.json; change to a
  work-owned ID like `ltd.resptech.skycast` before the first store upload,
  it can't be changed after that).
- Native projects generated with `npx expo prebuild` (ios/ and android/ are
  generated, gitignored, never hand-edited; regenerate with `--clean`).
- Release builds embed the JS bundle, so installed apps run standalone with no
  dev server or home network needed. All data sources are called straight from
  the phone, no API keys.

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

## Stage 2: work dev account (Response Technologies LTD, team KQ8C6P4W8H)

1. Swap DEVELOPMENT_TEAM to KQ8C6P4W8H (or set it in eas.json credentials).
   Builds then last a year and don't need re-signing weekly.
2. TestFlight: `npx eas-cli@latest build -p ios --profile production` then
   `eas submit -p ios`. Internal testers (up to 100) get it with no review;
   external testers need a light beta review.
3. Android: create a Play Console app, generate an upload keystore (EAS can
   manage it), `eas build -p android --profile production` (makes an .aab),
   `eas submit -p android`. Use the Internal testing track first.
   Note: new personal Play accounts need 12 testers for 14 days before
   production; an organization account skips that.

## Stage 3: store release checklist

- [ ] Final bundle ID / package under the company
- [ ] Open-Meteo commercial plan (free tier is non-commercial only) and
      check terms for NWS/Iowa State mesonet radar and RainViewer
- [ ] Privacy policy URL (location is used on-device only, no tracking)
- [ ] App Store privacy "nutrition label": Location (coarse/precise),
      not linked to identity, not used for tracking
- [ ] Data safety form on Play with the same answers
- [ ] Icons, splash, 6.9" and 6.5" iPhone screenshots, Play feature graphic
- [ ] Pricing: subscription via StoreKit / Play Billing (e.g. RevenueCat),
      or a one-time paid app (simpler, no in-app code needed)
- [ ] Attribution screen for data sources (Open-Meteo requires CC BY 4.0
      credit)
- [ ] OTA updates: `eas update` for JS-only fixes between store releases

## Rough cost to run
Apple Developer 99/yr (already covered by work account), Google Play 25 once,
Open-Meteo commercial from about 29/mo (USD). See pricing notes sent Dec 14.
