// Alert settings: severe-weather and forecast-change notification toggles, opened from the bell
// in the header. Native only (the web version has no notifications, so the button renders null).
// Notification permission is requested only when a toggle is switched on, never at launch.
import * as BackgroundTask from 'expo-background-task';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Place } from '../sources';
import { getNotificationPermission, notificationsSupported, requestNotificationPermission, type PermState } from './notify';
import { canSendForecastChangeAlerts } from './proGate';
import { DEFAULT_ALERT_SETTINGS, loadAlertSettings, saveAlertSettings, type AlertSettings } from './store';

const C = { bg: '#0b1220', card: '#131c2e', line: '#22304a', text: '#e5edf7', dim: '#8ea0bb', accent: '#3b82f6' };

export function AlertSettingsButton({ place, style, textStyle }: { place: Place; style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle> }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!notificationsSupported || open) return;
    loadAlertSettings().then((s) => setOn(s.severe || s.forecastChange));
  }, [open]);
  if (!notificationsSupported) return null;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={style} accessibilityRole="button" accessibilityLabel={`Alert settings, alerts ${on ? 'on' : 'off'}`}>
        <Text style={textStyle}>{on ? '🔔' : '🔕'}</Text>
      </Pressable>
      {open && <AlertSettingsSheet place={place} onClose={() => setOpen(false)} />}
    </>
  );
}

function AlertSettingsSheet({ place, onClose }: { place: Place; onClose: () => void }) {
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [perm, setPerm] = useState<PermState>('undetermined');
  const [pro, setPro] = useState(true);
  const [bgOk, setBgOk] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [s, p, isPro, bg] = await Promise.all([
        loadAlertSettings(),
        getNotificationPermission(),
        canSendForecastChangeAlerts().catch(() => false),
        BackgroundTask.getStatusAsync().catch(() => BackgroundTask.BackgroundTaskStatus.Restricted),
      ]);
      // permission revoked in system settings: show the toggles as off
      setSettings(p === 'granted' ? s : DEFAULT_ALERT_SETTINGS);
      setPerm(p);
      setPro(isPro);
      setBgOk(bg === BackgroundTask.BackgroundTaskStatus.Available);
    })();
  }, []);

  const toggle = useCallback(
    async (k: keyof AlertSettings, v: boolean) => {
      if (!settings || busy) return;
      setBusy(true);
      try {
        if (v) {
          const p = await requestNotificationPermission();
          setPerm(p);
          if (p !== 'granted') return; // stay off
        }
        const next = { ...settings, [k]: v };
        setSettings(next);
        await saveAlertSettings(next);
      } finally {
        setBusy(false);
      }
    },
    [settings, busy],
  );

  const anyOn = !!settings && (settings.severe || settings.forecastChange);
  const where = place.name === 'Current location' ? 'your current location' : place.name;
  return (
    <Modal visible animationType="slide" presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined} onRequestClose={onClose}>
      <SafeAreaView style={st.sheet} edges={Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom']}>
        <View style={st.head}>
          <Text style={st.h1}>Alerts</Text>
          <Pressable onPress={onClose} accessibilityRole="button" style={st.done}>
            <Text style={st.doneText}>Done</Text>
          </Pressable>
        </View>
        {!settings ? (
          <ActivityIndicator color="#fff" style={{ marginTop: 40 }} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
            <Text style={st.dim}>Alerts follow the last place you viewed in SkyCast, now {where}.</Text>

            <View style={st.card}>
              <Row
                title="Severe weather alerts"
                badge="FREE"
                body="New National Weather Service warnings rated Severe or Extreme, such as tornado, severe thunderstorm or flash flood warnings. US only."
                value={settings.severe}
                disabled={busy}
                onChange={(v) => toggle('severe', v)}
              />
              <View style={st.sep} />
              <Row
                title="Forecast change alerts"
                badge="PRO"
                body="When today's or tomorrow's forecast shifts a lot since you last looked: precip chance by 30+ points, the high or low by 5°F (3°C) or more, or the models' confidence changes. At most one every 6 hours."
                value={settings.forecastChange && pro}
                disabled={busy || !pro}
                onChange={(v) => toggle('forecastChange', v)}
              />
              {!pro && <Text style={[st.dim, { marginTop: 6 }]}>Included with SkyCast Pro.</Text>}
            </View>

            {perm === 'denied' && (
              <View style={[st.card, st.warn]}>
                <Text style={st.text}>Notifications for SkyCast are turned off in your device settings, so alerts can’t be shown.</Text>
                <Pressable onPress={() => Linking.openSettings().catch(() => {})} accessibilityRole="button" style={st.btn}>
                  <Text style={st.btnText}>Open Settings</Text>
                </Pressable>
              </View>
            )}
            {anyOn && !bgOk && (
              <View style={[st.card, st.warn]}>
                <Text style={st.text}>
                  Background refresh is off for SkyCast, so it can’t check for alerts while the app is closed.
                  {Platform.OS === 'ios' ? ' Turn on Background App Refresh (Settings › General) and turn off Low Power Mode.' : ' Check battery optimization settings for SkyCast.'}
                </Text>
              </View>
            )}

            <View style={st.card}>
              <Text style={st.label}>The fine print</Text>
              <Text style={[st.dim, { marginTop: 6 }]}>
                SkyCast checks for alerts in the background only when your phone lets it. Those checks can be hours apart, and may not happen at all in Low Power
                Mode, with Background App Refresh off, or after you swipe SkyCast away, so alerts can arrive late or not at all.
              </Text>
              <Text style={[st.text, { marginTop: 8, fontWeight: '600' }]}>
                Don’t rely on SkyCast for life-safety warnings. Keep Wireless Emergency Alerts on, use NOAA Weather Radio, and follow local officials.
              </Text>
              <Text style={[st.dim, { marginTop: 8 }]}>
                Alerts are generated on this device from National Weather Service and forecast data. There’s no SkyCast server and nothing about you is sent to us.
              </Text>
            </View>
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function Row({ title, badge, body, value, disabled, onChange }: { title: string; badge: string; body: string; value: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={st.rowTitle}>{title}</Text>
          <Text style={[st.badge, badge === 'PRO' && { color: '#facc15', borderColor: '#facc15' }]}>{badge}</Text>
        </View>
        <Text style={[st.dim, { marginTop: 4 }]}>{body}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={title} trackColor={{ true: C.accent }} />
    </View>
  );
}

const st = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.line },
  h1: { color: '#fff', fontSize: 20, fontWeight: '700', flex: 1 },
  done: { paddingHorizontal: 12, paddingVertical: 6 },
  doneText: { color: '#60a5fa', fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14 },
  warn: { borderLeftWidth: 4, borderLeftColor: '#eab308' },
  sep: { height: 1, backgroundColor: C.line, marginVertical: 12 },
  rowTitle: { color: '#fff', fontSize: 16, fontWeight: '600' },
  badge: { color: '#22c55e', borderColor: '#22c55e', borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, fontSize: 10, fontWeight: '800', overflow: 'hidden' },
  text: { color: C.text, fontSize: 14, lineHeight: 20 },
  dim: { color: C.dim, fontSize: 13, lineHeight: 18 },
  label: { color: '#fff', fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  btn: { alignSelf: 'flex-start', marginTop: 10, backgroundColor: C.accent, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  btnText: { color: '#fff', fontWeight: '600' },
});
