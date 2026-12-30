// Alert state persisted with AsyncStorage: settings, which NWS alerts we've already notified
// about (or shown in the app), the forecast baseline for change alerts, and the rate limit.
// Everything stays on the device.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ConsensusDay } from '../consensus';
import { mergeBaseline, type Baseline } from './forecastChange';
import { pruneNotified, withNotified, type NotifiedMap } from './dedupe';
import type { NwsAlert } from './nws';

const K = {
  settings: 'skycast.alerts.settings.v1',
  notified: 'skycast.alerts.notified.v1',
  baseline: 'skycast.alerts.baseline.v1',
  rate: 'skycast.alerts.rate.v1',
};

export type AlertSettings = { severe: boolean; forecastChange: boolean };
export const DEFAULT_ALERT_SETTINGS: AlertSettings = { severe: false, forecastChange: false };

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
const writeJson = (key: string, v: unknown) => AsyncStorage.setItem(key, JSON.stringify(v)).catch(() => {});

export const loadAlertSettings = async (): Promise<AlertSettings> => ({ ...DEFAULT_ALERT_SETTINGS, ...(await readJson<Partial<AlertSettings>>(K.settings, {})) });
export const saveAlertSettings = (s: AlertSettings) => writeJson(K.settings, s);

// --- NWS alert dedupe (pure helpers in dedupe.ts) ---
export const loadNotified = () => readJson<NotifiedMap>(K.notified, {});
export const saveNotified = (m: NotifiedMap) => writeJson(K.notified, m);

// Called when the app shows alerts on screen: no need to notify about them again later.
export async function markAlertsSeen(alerts: NwsAlert[]) {
  if (!alerts.length) return;
  const now = Date.now();
  const m = pruneNotified(await loadNotified(), now);
  const fresh = alerts.filter((a) => !m[a.id]);
  if (fresh.length) await saveNotified(withNotified(m, fresh, now));
}

// --- forecast-change baseline + rate limit ---
export const loadBaseline = () => readJson<Baseline | null>(K.baseline, null);
export const saveBaseline = (b: Baseline) => writeJson(K.baseline, b);

export async function recordForecastSeen(key: string, unit: 'F' | 'C', days: ConsensusDay[]) {
  if (days.length < 2) return;
  await saveBaseline(mergeBaseline(await loadBaseline(), key, unit, days, 'seen'));
}

export type RateMap = Record<string, number>; // place key -> last forecast-change notification (ms)
export const loadRate = () => readJson<RateMap>(K.rate, {});
export async function saveRate(m: RateMap, now = Date.now()) {
  const out: RateMap = {};
  for (const [k, t] of Object.entries(m)) if (now - t < 864e5) out[k] = t;
  await writeJson(K.rate, out);
}
