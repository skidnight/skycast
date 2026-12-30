// Feeds the home/lock screen widgets. No server and no push: the widget data is
// rebuilt only when the app loads a forecast or when the OS runs our background
// refresh (expo-background-task). Both paths go through writeWidgets().
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { agreementSummary, consensusDaily, consensusHourly, type ConsensusDay } from './consensus';
import { calibrationFor, type Calibration } from './scoreboard';
import { fetchAll, type Place, type SourceForecast } from './sources';
import { wx } from './weatherCodes';
import ForecastWidget from './widgets/Forecast';
import { plistSafe, type ForecastWidgetProps, type WidgetDay } from './widgets/types';

const CTX_KEY = 'skycast.widget.ctx.v1';
export const STALE_MS = 6 * 3600e3;

// Everything the background task needs to rebuild the same consensus the app showed.
export type WidgetContext = { place: Place; unit: 'F' | 'C'; weights: Record<string, number> | null; cal: Calibration | null; updated: number };

const shortDay = (date: string, i: number) => (i === 0 ? 'Today' : new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }));

function toDay(d: ConsensusDay, i: number): WidgetDay {
  const w = wx(d.code);
  return { date: d.date, label: shortDay(d.date, i), hi: d.hi, lo: d.lo, pop: d.pop, icon: w.icon, cond: w.label, conf: d.confidence };
}

// Hourly timeline entries (next 12h) so the widget's "now" temp keeps moving without
// any refresh, then flips to stale (dimmed dots) once the data is older than 6h.
export function buildTimeline(ctx: WidgetContext, sources: SourceForecast[], now = Date.now()) {
  const weights = ctx.weights ?? undefined;
  const days = consensusDaily(sources, ctx.unit, weights, calibrationFor(ctx.cal));
  if (!days.length) return [];
  const hours = days.slice(0, 2).flatMap((d) => consensusHourly(sources, d.date, weights));
  const base = {
    place: ctx.place.name,
    unit: ctx.unit,
    updated: ctx.updated,
    updatedAt: new Date(ctx.updated).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
    agree: agreementSummary(days[0], ctx.unit),
    days: days.slice(0, 4).map(toDay),
  };
  const startHour = new Date(now);
  startHour.setMinutes(0, 0, 0);
  const entries: { date: Date; props: ForecastWidgetProps }[] = [];
  for (let k = 0; k <= 12; k++) {
    const at = new Date(startHour.getTime() + k * 3600e3);
    const h = hours.find((x) => new Date(x.time).getTime() === at.getTime());
    const date = k === 0 ? new Date(now) : at;
    // once the clock passes midnight, "today" in the widget should move forward a day
    const di = Math.max(0, days.findIndex((d) => d.date === ymdLocal(at)));
    entries.push({
      date,
      props: {
        ...base,
        days: days.slice(di, di + 4).map((d, i) => toDay(d, i)),
        temp: h?.temp ?? days[di]?.hi ?? null,
        icon: wx(h?.code ?? days[di]?.code ?? null).icon,
        stale: date.getTime() - ctx.updated >= STALE_MS,
      },
    });
  }
  return entries;
}

const ymdLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function push(entries: { date: Date; props: ForecastWidgetProps }[]) {
  if (!entries.length || Platform.OS === 'web') return;
  try {
    const safe = entries.map((e) => ({ date: e.date, props: plistSafe(e.props) }));
    if (Platform.OS === 'ios') ForecastWidget.updateTimeline(safe);
    else ForecastWidget.updateSnapshot(safe[0].props); // Android has no timelines
  } catch {
    // widget extension missing (Expo Go / web): ignore
  }
}

// Called by the app after every successful forecast load.
export async function writeWidgets(ctx: Omit<WidgetContext, 'updated'>, sources: SourceForecast[]) {
  if (Platform.OS === 'web' || !sources.length) return;
  const full: WidgetContext = { ...ctx, updated: Date.now() };
  AsyncStorage.setItem(CTX_KEY, JSON.stringify(full)).catch(() => {});
  push(buildTimeline(full, sources));
}

// The last place/units/weights the app showed (also what background alerts follow).
export async function loadWidgetContext(): Promise<WidgetContext | null> {
  const raw = await AsyncStorage.getItem(CTX_KEY);
  return raw ? (JSON.parse(raw) as WidgetContext) : null;
}

// Called from the background task: refetch for the last place the app showed and
// reuse the weights/peak correction the app last computed (no extra API calls).
// Returns what it fetched so the alert checks can reuse it.
export async function refreshWidgetsInBackground(): Promise<{ ctx: WidgetContext; sources: SourceForecast[] } | null> {
  const ctx = await loadWidgetContext();
  if (!ctx) return null;
  const sources = await fetchAll(ctx.place, { temp: ctx.unit });
  if (!sources.length) return null;
  await writeWidgets({ place: ctx.place, unit: ctx.unit, weights: ctx.weights, cal: ctx.cal }, sources);
  return { ctx, sources };
}
