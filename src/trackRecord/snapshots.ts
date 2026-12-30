// On-device forecast snapshots: the raw material for the track record (see trackRecord.ts).
//
// Open-Meteo's Previous Runs API (what each model said 1 and 3 days earlier) isn't in the commercial
// Standard plan, so the app keeps its own copy instead: whenever it fetches a forecast, it saves what each
// model says about tomorrow (lead 1) and three days out (lead 3), at most once per place, target day and
// lead. Once the day is over it can be graded against what was observed. There's no server and the OS
// decides when (if ever) background work runs, so this is opportunistic: days nobody fetched a forecast
// for simply have no snapshot.
//
// Saved per lead: each Open-Meteo model's 24 hourly temps for the target day and its daily precip total
// (exactly what the scorecard grades), plus every source's own daily hi/lo/pop/precip as the app showed
// them (NWS, MET Norway...), for future per-source grading. About 1.5 KB per place per target day, kept
// for KEEP_DAYS days (~75 KB per place) and at most MAX_TRACKS places, so storage stays under ~1 MB.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MODELS, type Place, type SourceForecast } from '../sources';
import { loadSaved, placeKey } from '../storage';

export const LEADS = [1, 3] as const;
export type Lead = (typeof LEADS)[number];
export const KEEP_DAYS = 45; // target days older than this are pruned (30-day window + room to learn the peak correction)
export const MAX_TRACKS = 12; // places kept; least recently captured non-saved places go first
export const MATCH_KM = 3; // a fetch this close to an existing track adds to it (GPS jitter, "My location" at a saved place)
const MIN_HOURS = 20; // same bar the scoreboard uses for a usable day

const MODEL_IDS = new Set(MODELS.map((m) => m.id));
const INDEX_KEY = 'skycast.track.index.v1';
const trackStorageKey = (key: string) => `skycast.track.v1.${key}`;

export type LeadSnap = {
  on: string; // place-local date the forecast was captured (target date minus lead)
  at: number; // capture time, epoch ms
  u: 'F' | 'C'; // unit the values below are in (the unit the app was showing)
  t: Record<string, (number | null)[]>; // model id -> 24 hourly temps for the target day, 00:00..23:00 local
  p: Record<string, number | null>; // model id -> daily precip total (in or mm)
  d: Record<string, [number | null, number | null, number | null, number | null]>; // source id -> raw daily [hi, lo, pop, precip]
};
export type DaySnaps = Partial<Record<Lead, LeadSnap>>;
export type TrackMeta = { key: string; name: string; lat: number; lon: number; off: number; updated: number };
export type Track = TrackMeta & { days: Record<string, DaySnaps> }; // target date -> snapshots by lead
export type Capture = { on: string; off: number; byDate: Record<string, DaySnaps> };

const pad = (n: number) => String(n).padStart(2, '0');
const ymdUtc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const addDays = (ymd: string, n: number) => ymdUtc(new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10) + n)));
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
// Today's date at the place (offset = Open-Meteo's utc_offset_seconds for it).
export const localToday = (offsetSec: number, now = Date.now()) => ymdUtc(new Date(now + offsetSec * 1000));

const round = (x: number | null | undefined, k: number) => (typeof x === 'number' && isFinite(x) ? Math.round(x * k) / k : null);

// Models in this snapshot with a usable day of hourly temps.
export const modelsWithData = (s: LeadSnap | undefined) => (s ? Object.values(s.t).filter((xs) => xs.filter((x) => x != null).length >= MIN_HOURS).length : 0);

// Pure: pull tomorrow's and day-3's numbers out of a fetched forecast. Null when there are no
// Open-Meteo models in it (they carry the place's local date and UTC offset).
export function buildCapture(sources: SourceForecast[], unit: 'F' | 'C', at = Date.now()): Capture | null {
  const models = sources.filter((s) => MODEL_IDS.has(s.id) && s.daily.length);
  if (!models.length) return null;
  const on = models[0].daily[0].date; // Open-Meteo starts the daily series at today, place-local
  const off = models.find((m) => typeof m.utcOffset === 'number')?.utcOffset ?? 0;
  const byDate: Capture['byDate'] = {};
  for (const lead of LEADS) {
    const date = addDays(on, lead);
    const snap: LeadSnap = { on, at, u: unit, t: {}, p: {}, d: {} };
    for (const m of models) {
      const temps: (number | null)[] = Array(24).fill(null);
      for (const h of m.hourly) if (h.time.startsWith(date)) temps[+h.time.slice(11, 13)] = round(h.temp, 100);
      if (temps.some((x) => x != null)) snap.t[m.id] = temps;
      const day = m.daily.find((x) => x.date === date);
      if (day) snap.p[m.id] = round(day.precip, 1000);
    }
    for (const s of sources) {
      const day = s.daily.find((x) => x.date === date);
      if (day) snap.d[s.id] = [round(day.hi, 10), round(day.lo, 10), round(day.pop, 1), round(day.precip, 1000)];
    }
    if (modelsWithData(snap) > 0) byDate[date] = { [lead]: snap };
  }
  return Object.keys(byDate).length ? { on, off, byDate } : null;
}

// Pure: add a capture to a place's track. One snapshot per target day and lead: the first one of the day
// wins (so a late-evening refresh can't make the "1 day out" grade look better than what was shown that
// morning), unless it was incomplete and the new one has more models. Prunes target days older than
// KEEP_DAYS. `changed` is false when nothing new was stored (skip the write).
export function mergeCapture(prev: Track | null, cap: Capture, meta: Omit<TrackMeta, 'off' | 'updated'>, now = Date.now()): { track: Track; changed: boolean } {
  const days: Track['days'] = {};
  const oldest = addDays(cap.on, -KEEP_DAYS);
  let changed = false;
  for (const [date, snaps] of Object.entries(prev?.days ?? {})) {
    if (date >= oldest) days[date] = { ...snaps };
    else changed = true;
  }
  for (const [date, snaps] of Object.entries(cap.byDate)) {
    for (const lead of LEADS) {
      const s = snaps[lead];
      if (!s) continue;
      const have = days[date]?.[lead];
      if (have && modelsWithData(have) >= modelsWithData(s)) continue;
      days[date] = { ...days[date], [lead]: s };
      changed = true;
    }
  }
  const track: Track = { ...meta, off: cap.off, updated: changed ? now : (prev?.updated ?? now), days };
  return { track, changed: changed || !prev };
}

// Rough distance, fine at these scales.
export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number) {
  const x = (bLon - aLon) * Math.cos((((aLat + bLat) / 2) * Math.PI) / 180) * 111.32;
  const y = (bLat - aLat) * 110.57;
  return Math.sqrt(x * x + y * y);
}

export function nearestTrack(index: TrackMeta[], lat: number, lon: number, maxKm = MATCH_KM): TrackMeta | null {
  let best: TrackMeta | null = null, bestD = Infinity;
  for (const m of index) {
    const d = distanceKm(m.lat, m.lon, lat, lon);
    if (d <= maxKm && d < bestD) {
      best = m;
      bestD = d;
    }
  }
  return best;
}

// Pure: which tracks to drop to get back to `max`. Never the one just written; saved places last.
export function tracksToEvict(index: TrackMeta[], saved: Place[], keep: string, max = MAX_TRACKS): string[] {
  if (index.length <= max) return [];
  const isSaved = (m: TrackMeta) => saved.some((p) => distanceKm(m.lat, m.lon, p.lat, p.lon) <= MATCH_KM);
  return index
    .filter((m) => m.key !== keep)
    .sort((a, b) => Number(isSaved(a)) - Number(isSaved(b)) || a.updated - b.updated)
    .slice(0, index.length - max)
    .map((m) => m.key);
}

// --- storage (AsyncStorage; localStorage on web) ---
async function readJson<T>(key: string): Promise<T | null> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
export const loadTrackIndex = async () => (await readJson<TrackMeta[]>(INDEX_KEY)) ?? [];
export const loadTrack = (key: string) => readJson<Track>(trackStorageKey(key));
export async function loadTrackFor(p: Place): Promise<Track | null> {
  const hit = nearestTrack(await loadTrackIndex(), p.lat, p.lon);
  return hit ? loadTrack(hit.key) : null;
}

// The foreground app and the background task can both log; serialise read-modify-write cycles.
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// Call after every successful forecast fetch (app load, pull-to-refresh, background refresh).
// Cheap and idempotent within a day; never throws. Returns true when something new was stored.
export function logForecastSnapshot(p: Place, unit: 'F' | 'C', sources: SourceForecast[], now = Date.now()): Promise<boolean> {
  const cap = buildCapture(sources, unit, now);
  if (!cap) return Promise.resolve(false);
  return locked(async () => {
    const index = await loadTrackIndex();
    const hit = nearestTrack(index, p.lat, p.lon);
    const prev = hit ? await loadTrack(hit.key) : null;
    const key = prev?.key ?? placeKey(p);
    // keep a real name over "Current location" (e.g. "My location" at a saved place)
    const name = p.name !== 'Current location' || !prev ? p.name : prev.name;
    const { track, changed } = mergeCapture(prev, cap, { key, name, lat: prev?.lat ?? p.lat, lon: prev?.lon ?? p.lon }, now);
    if (!changed && prev?.name === name) return false;
    const meta: TrackMeta = { key, name, lat: track.lat, lon: track.lon, off: track.off, updated: track.updated };
    let next = [...index.filter((m) => m.key !== key), meta];
    const drop = tracksToEvict(next, await loadSaved(), key);
    if (drop.length) {
      await AsyncStorage.multiRemove(drop.map(trackStorageKey));
      next = next.filter((m) => !drop.includes(m.key));
    }
    await AsyncStorage.setItem(trackStorageKey(key), JSON.stringify(track));
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(next));
    return changed;
  }).catch(() => false);
}
