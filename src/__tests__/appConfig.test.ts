/**
 * @jest-environment node
 */
// Permission regression guard: introspects the real Expo config (same as `npx expo config --type introspect`,
// all config plugins applied) and checks SkyCast only declares what it uses: when-in-use location, local
// notifications, background fetch for the widgets/alerts. Library manifests merged by Gradle (WorkManager,
// expo-notifications' FCM/ShortcutBadger) are covered by android.blockedPermissions, checked here too.
const root = process.cwd(); // jest runs from the project root (package.json "jest" config)
/* eslint-disable @typescript-eslint/no-require-imports */
const { getPrebuildConfigAsync } = require('@expo/prebuild-config');
const { compileModsAsync } = require('@expo/config-plugins/build/plugins/mod-compiler.js');
/* eslint-enable @typescript-eslint/no-require-imports */

let cfg: any;
beforeAll(async () => {
  // what `expo config --type introspect` does: prebuild config, then run the mods without writing files
  const platforms = ['ios', 'android'];
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {}); // prebuild's unrelated plugin notices
  try {
    cfg = (await getPrebuildConfigAsync(root, { platforms })).exp;
    await compileModsAsync(cfg, { projectRoot: root, introspect: true, platforms, assertMissingModProviders: false });
  } finally {
    warn.mockRestore();
  }
}, 60000);

describe('declared permissions', () => {
  it('iOS asks only for when-in-use location, with a clear string', () => {
    const plist = cfg.ios.infoPlist;
    const usage = Object.keys(plist).filter((k) => /UsageDescription$/.test(k));
    expect(usage).toEqual(['NSLocationWhenInUseUsageDescription']);
    expect(plist.NSLocationWhenInUseUsageDescription).toMatch(/^SkyCast uses your location while you're using the app/);
    expect(plist.NSLocationTemporaryUsageDescriptionDictionary).toBeUndefined();
    expect(plist.UIBackgroundModes).toEqual(['fetch', 'processing']); // no 'location', no 'remote-notification'
  });

  it('iOS has no push entitlement (notifications are local only)', () => {
    expect(cfg.ios.entitlements?.['aps-environment']).toBeUndefined();
    expect(cfg.ios.infoPlist.ExpoWidgets_EnablePushNotifications).toBe(false);
  });

  it("expo-location's motion code is compiled out (no CoreMotion reference without a purpose string)", () => {
    expect(cfg.ios.infoPlist.NSMotionUsageDescription).toBeUndefined();
    // the plugin option that also sets Podfile property expo.location.motionActivityEnabled=false, which builds
    // ExpoLocation with -DEXPO_LOCATION_DISABLE_MOTION (verified in a throwaway prebuild's Podfile.properties.json)
    const loc = cfg.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-location')[1];
    expect(loc.motionUsagePermission).toBe(false);
  });

  it('Android: foreground location only, and background/motion/overlay/storage/push/badge permissions blocked', () => {
    expect(cfg.android.permissions).toEqual(['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION']);
    expect(cfg.android.blockedPermissions).toEqual(
      expect.arrayContaining([
        'android.permission.ACCESS_BACKGROUND_LOCATION',
        'android.permission.FOREGROUND_SERVICE_LOCATION',
        'android.permission.ACTIVITY_RECOGNITION',
        'com.google.android.gms.permission.ACTIVITY_RECOGNITION',
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
        'com.google.android.c2dm.permission.RECEIVE',
        'com.android.launcher.permission.INSTALL_SHORTCUT',
      ]),
    );
    // never block what the app needs
    for (const p of ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'INTERNET', 'POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED', 'WAKE_LOCK', 'FOREGROUND_SERVICE']) {
      expect(cfg.android.blockedPermissions).not.toContain(`android.permission.${p}`);
    }
  });
});
