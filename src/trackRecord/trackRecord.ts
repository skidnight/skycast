// The track record ("Our track record here"), built on the device.
//
// Grading is unchanged and lives in scoreboard.ts (computeScoreboard: consensus rebuilt from each model's
// hourly temps 1 and 3 days ahead, rain call, walk-forward peak correction, 10/30-day stats). What changed
// is where the old forecasts come from:
//   - device (default): the snapshots the app saved whenever it fetched a forecast (snapshots.ts). Works on
//     Open-Meteo's Standard plan. Starts empty and fills in one day at a time; until MIN_GRADED days are
//     graded the card says how far along it is instead of showing grades.
//   - previous-runs (optional backfill): Open-Meteo's Previous Runs API, which reconstructs the last 31 days
//     at once. Only called when plan.ts allows it (no key = free dev/non-commercial hosts, or a flag saying
//     the paid plan includes it). Snapshots are still logged so nothing is lost if the plan changes.
// Truth is the same either way: the nearest NWS station's official daily max/min/precip via IEM in the
// US (stationDaily), else the models' own recent analyses from the Forecast API's past_days, labelled
// "estimated".
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Weights } from '../consensus';
import { computeScoreboard, fetchScoreboard, stationDaily, type Scoreboard, type Truth } from '../scoreboard';
import { openMeteoJson } from '../openMeteoGate';
import { MODELS, openMeteoUrl, type Place, type Units } from '../sources';
import { previousRunsAllowed } from './plan';
import { addDays, daysBetween, LEADS, loadTrackFor, localToday, type Track } from './snapshots';

export const MIN_GRADED = 7; // computeScoreboard's own minimum; no grades before this
export type TrackProgress = {
  graded: number; // completed days with a saved forecast and an observation
  need: number; // MIN_GRADED
  pending: number; // future days that already have a saved forecast waiting
  since: string | null; // first target day with a saved forecast
  checked: boolean; // false when observations couldn't be fetched (offline), so `graded` is unknown
};
export type TrackRecord = {
  place: string;
  unit: 'F' | 'C';
  basis: 'device' | 'previous-runs';
  sb: Scoreboard | null;
  progress: TrackProgress;
};

const pad = (n: number) => String(n).padStart(2, '0');

export function convertTemp(x: number, from: 'F' | 'C', to: 'F' | 'C') {
  if (from === to) return x;
  return Math.round((to === 'C' ? ((x - 32) * 5) / 9 : (x * 9) / 5 + 32) * 100) / 100;
}
// rounded so a stored 0.01 in comes back as exactly 0.25 mm and vice versa (the wet threshold)
export function convertPrecip(x: number, from: 'F' | 'C', to: 'F' | 'C') {
  if (from === to) return x;
  return to === 'C' ? Math.round(x * 25.4 * 100) / 100 : Math.round((x / 25.4) * 1000) / 1000;
}

// Completed target days (before the place's today) that have at least one saved lead.
export function gradableDates(track: Track, today: string): string[] {
  return Object.keys(track.days)
    .filter((d) => d < today && LEADS.some((l) => track.days[d][l]))
    .sort();
}

// Pure: lay the snapshots out in the shape computeScoreboard reads (Open-Meteo Previous Runs, hourly,
// timezone=auto) so the device and backfill paths share one grading engine. The daily precip total goes
// in the first hour of the day (computeScoreboard only sums the day). `analysis` is the Forecast API's
// past_days response, used only for the estimated truth where there's no station.
export function snapshotsAsPreviousRuns(track: Track, analysis: any | null, u: Units, today: string) {
  const H: Record<string, (string | number | null)[]> = { time: [] };
  const push = (k: string, v: string | number | null) => (H[k] ??= []).push(v);
  const aIdx = new Map<string, number>();
  ((analysis?.hourly?.time ?? []) as string[]).forEach((t, i) => aIdx.set(t, i));
  for (const date of gradableDates(track, today)) {
    for (let h = 0; h < 24; h++) {
      const time = `${date}T${pad(h)}:00`;
      push('time', time);
      const ai = aIdx.get(time);
      for (const m of MODELS) {
        for (const lead of LEADS) {
          const s = track.days[date][lead];
          const t = s?.t[m.id]?.[h];
          const p = s?.p[m.id];
          push(`temperature_2m_previous_day${lead}_${m.id}`, s && t != null ? convertTemp(t, s.u, u.temp) : null);
          push(`precipitation_previous_day${lead}_${m.id}`, s && p != null ? (h === 0 ? convertPrecip(p, s.u, u.temp) : 0) : null);
        }
        push(`temperature_2m_${m.id}`, ai == null ? null : (analysis.hourly[`temperature_2m_${m.id}`]?.[ai] ?? null));
        push(`precipitation_${m.id}`, ai == null ? null : (analysis.hourly[`precipitation_${m.id}`]?.[ai] ?? null));
      }
    }
  }
  return { hourly: H, utc_offset_seconds: track.off };
}

// Pure: the saved 1-day-ahead hourly temps of the last `days` days (through today) in the shape
// fetchVerification reads from Previous Runs with timezone=GMT, for on-device model weighting.
// `analysis` (Forecast API past_days, timezone=GMT) is only needed where there's no station.
export function snapshotsAsVerificationRuns(track: Track, analysis: any | null, u: Units, now: number, days: number) {
  const today = localToday(track.off, now);
  const from = addDays(today, -days);
  const H: Record<string, (string | number | null)[]> = { time: [] };
  const push = (k: string, v: string | number | null) => (H[k] ??= []).push(v);
  const aIdx = new Map<string, number>();
  ((analysis?.hourly?.time ?? []) as string[]).forEach((t, i) => aIdx.set(t, i));
  const dates = Object.keys(track.days)
    .filter((d) => d >= from && d <= today && track.days[d][1])
    .sort();
  for (const date of dates) {
    const s = track.days[date][1]!;
    for (let h = 0; h < 24; h++) {
      const time = new Date(Date.parse(`${date}T${pad(h)}:00:00Z`) - track.off * 1000).toISOString().slice(0, 16);
      push('time', time);
      const ai = aIdx.get(time);
      for (const m of MODELS) {
        const t = s.t[m.id]?.[h];
        push(`temperature_2m_previous_day1_${m.id}`, t == null ? null : convertTemp(t, s.u, u.temp));
        push(`temperature_2m_${m.id}`, ai == null ? null : (analysis.hourly[`temperature_2m_${m.id}`]?.[ai] ?? null));
      }
    }
  }
  return dates.length ? { hourly: H, days: Math.min(days, dates.length) } : null;
}

// Pure: how many of `dates` can actually be graded with this truth.
export function countGraded(dates: string[], truth: Truth | null, analysis: any | null): number {
  if (truth) return dates.filter((d) => truth.byDate.get(d)?.hi != null).length;
  const hours = new Map<string, number>();
  ((analysis?.hourly?.time ?? []) as string[]).forEach((t, i) => {
    if (MODELS.some((m) => typeof analysis.hourly[`temperature_2m_${m.id}`]?.[i] === 'number')) hours.set(t.slice(0, 10), (hours.get(t.slice(0, 10)) ?? 0) + 1);
  });
  return dates.filter((d) => (hours.get(d) ?? 0) >= 20).length;
}

// The models' own recent past (≈ their analyses) from the regular Forecast API, which the Standard plan
// includes. Same variables computeScoreboard's estimated truth reads from Previous Runs.
export async function fetchRecentAnalysis(p: Place, u: Units, pastDays: number, opts: { hourly?: string; timezone?: string } = {}): Promise<any | null> {
  const q = new URLSearchParams({
    latitude: String(p.lat),
    longitude: String(p.lon),
    hourly: opts.hourly ?? 'temperature_2m,precipitation',
    models: MODELS.map((m) => m.id).join(','),
    past_days: String(Math.max(1, Math.min(92, pastDays))),
    forecast_days: '1',
    timezone: opts.timezone ?? 'auto',
    temperature_unit: u.temp === 'F' ? 'fahrenheit' : 'celsius',
    precipitation_unit: u.temp === 'F' ? 'inch' : 'mm',
  });
  try {
    return await openMeteoJson(openMeteoUrl(`https://api.open-meteo.com/v1/forecast?${q}`));
  } catch {
    return null; // refused/paused (openMeteoGate.ts) or down: grading outside the US just waits
  }
}

const CACHE_MS = 6 * 3600e3;
const cacheKey = (trackKey: string, u: Units, weighted: boolean) => `skycast.trackrecord.v1.${trackKey}.${u.temp}.${weighted ? 'w' : 'u'}`;

export async function fetchTrackRecord(p: Place, u: Units, weights?: Weights, opts: { backfill?: boolean; now?: number } = {}): Promise<TrackRecord> {
  const now = opts.now ?? Date.now();
  const track = await loadTrackFor(p);
  const today = localToday(track?.off ?? -new Date(now).getTimezoneOffset() * 60, now);
  const dates = track ? gradableDates(track, today) : [];
  const all = track ? Object.keys(track.days).sort() : [];
  const progress = (graded: number, checked = true): TrackProgress => ({ graded, need: MIN_GRADED, pending: all.filter((d) => d >= today).length, since: all[0] ?? null, checked });
  const base = { place: p.name, unit: u.temp };

  if (opts.backfill ?? previousRunsAllowed()) {
    const sb = await fetchScoreboard(p, u, weights).catch(() => null);
    if (sb) return { ...base, basis: 'previous-runs', sb, progress: progress(sb.rows.length) };
    // backfill failed (plan doesn't include it, API down): fall through to what the device has
  }
  const device = (graded: number, sb: Scoreboard | null = null, checked = true): TrackRecord => ({ ...base, basis: 'device', sb, progress: progress(graded, checked) });
  if (!track || !dates.length) return device(0); // nothing to grade yet: no network calls

  const key = cacheKey(track.key, u, !!weights);
  const sig = `${today}|${dates.length}|${dates[dates.length - 1]}`; // a newly completed day invalidates
  try {
    const hit = await AsyncStorage.getItem(key);
    if (hit) {
      const c = JSON.parse(hit) as { sig: string; updated: number; rec: TrackRecord };
      // grades are cached; the saved-forecast counts are always fresh
      if (c.sig === sig && now - c.updated < CACHE_MS) return { ...c.rec, place: p.name, progress: progress(c.rec.progress.graded) };
    }
  } catch {}

  // IEM wants enough days to tell whether a station reports at all, independent of how many we saved
  const truth = await stationDaily(p, u, Array.from({ length: 31 }, (_, i) => addDays(today, i - 31)));
  const analysis = truth ? null : await fetchRecentAnalysis(p, u, daysBetween(dates[0], today) + 1);
  if (!truth && !analysis) return device(0, null, false); // offline: try again next time, don't cache
  const graded = countGraded(dates, truth, analysis);
  const sb = graded >= MIN_GRADED ? computeScoreboard(snapshotsAsPreviousRuns(track, analysis, u, today), truth, u, weights, p.name, today) : null;
  const rec = device(graded, sb);
  AsyncStorage.setItem(key, JSON.stringify({ sig, updated: now, rec })).catch(() => {});
  return rec;
}

// One line for the cold-start card, e.g. "Building your track record here: 3 of 7 days so far."
export function buildingLine(pr: TrackProgress): string {
  return `Building your track record here: ${pr.graded} of ${pr.need} day${pr.need === 1 ? '' : 's'} so far.`;
}
