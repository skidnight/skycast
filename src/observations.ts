// Station truth for the scoreboard and its peak correction: the nearest NWS station's official daily
// max/min (and precip) for the days being graded. The peak correction that adjusts today's highs/lows
// is learned from these, so a flaky fetch here used to make the correction (and the numbers on screen)
// jump around. It is now robust in layers:
//  1. Every request has a timeout and one retry (fetchJson). If IEM itself is down we stop asking it
//     about further stations instead of waiting on each in turn.
//  2. The last good per-day obs are cached on device (AsyncStorage). A cache younger than OBS_FRESH_MS
//     that already has yesterday is used with no network at all; an older one (up to OBS_MAX_AGE_MS) is
//     the fallback when every live source fails, and is topped up by whatever live data does arrive.
//  3. When IEM (mesonet.agron.iastate.edu) fails, api.weather.gov station observations stand in. The
//     midnight METAR's 24-hour max/min group is the same official daily extreme IEM reports; days without
//     it use that day's METAR readings plus the 6-hourly max/min groups. NWS keeps only ~7 days, so this
//     tops up the cache rather than replacing it.
//  4. If nothing usable is left we return null and the scoreboard falls back to the models' own analysis,
//     labelled "estimated", exactly as it does outside the US.
// Whatever happens here only changes the calibration fed to consensusDaily(), which applies it to the
// per-source rows and the consensus alike, so the screen stays on one basis.
// Values are stored in F / inches (IEM's units) and converted on the way out.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchJson, isRetryable, withTimeout } from './http';
import { NWS_H, nwsPoint, type Place, type Units } from './sources';

export type ObsSrc = 'iem' | 'nws24' | 'nws'; // IEM daily summary | NWS 24-hour METAR group | NWS readings
export type ObsDay = { hi: number | null; lo: number | null; precip: number | null; src: ObsSrc };
export type ObsStation = { id: string; name: string; network?: string };
export type ObsCache = { v: 1; station: ObsStation; fetchedAt: number; days: Record<string, ObsDay> };
export type StationTruth = {
  label: string;
  estimated: false;
  byDate: Map<string, { hi: number | null; lo: number | null; precip: number | null }>;
  via: 'live' | 'cache' | 'stale-cache'; // stale-cache = live sources failed, served the saved obs
};

// Tunables (exported so tests can shorten them).
export const OBS_TUNING = {
  freshMs: 6 * 3600e3, // matches the scoreboard cache: no refetch within this if yesterday is in
  maxAgeMs: 14 * 864e5, // saved obs older than this are dropped rather than served
  keepDays: 45, // prune per-day entries older than this
  minDays: 7, // same bar the scoreboard needs to grade anything
  timeoutMs: 8000, // per request
  retries: 1,
  backoffMs: 600,
  phaseBudgetMs: 25000, // cap on each of the IEM and NWS phases
  nwsPages: 4, // ~7 days of obs at a busy ASOS is 2 pages of 500
};

const IEM = 'https://mesonet.agron.iastate.edu/api/1';
const RANK: Record<ObsSrc, number> = { iem: 3, nws24: 2, nws: 1 };
const pad = (n: number) => String(n).padStart(2, '0');
const ymdUtc = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const r1 = (x: number) => Math.round(x * 10) / 10;
const cToF = (c: number) => r1((c * 9) / 5 + 32);
const fToU = (f: number, u: Units) => (u.temp === 'F' ? f : ((f - 32) * 5) / 9);
const inToU = (x: number, u: Units) => (u.temp === 'F' ? x : x * 25.4);

export const obsCacheKey = (p: Place) => `skycast.obs.v1.${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;

export async function loadObsCache(p: Place, now = Date.now()): Promise<ObsCache | null> {
  try {
    const raw = await AsyncStorage.getItem(obsCacheKey(p));
    if (!raw) return null;
    const c = JSON.parse(raw) as ObsCache;
    if (c?.v !== 1 || !c.station?.id || typeof c.fetchedAt !== 'number' || !c.days) return null;
    return now - c.fetchedAt <= OBS_TUNING.maxAgeMs ? c : null;
  } catch {
    return null; // unreadable cache behaves like no cache
  }
}

// Per date, keep the better source (IEM > NWS 24h group > NWS readings); on a tie the newer data wins.
export function mergeDays(older: Record<string, ObsDay>, newer: Record<string, ObsDay>): Record<string, ObsDay> {
  const out = { ...older };
  for (const [d, x] of Object.entries(newer)) if (!out[d] || RANK[x.src] >= RANK[out[d].src]) out[d] = x;
  return out;
}

const prune = (days: Record<string, ObsDay>, now: number) => {
  const cut = ymdUtc(now - OBS_TUNING.keepDays * 864e5);
  return Object.fromEntries(Object.entries(days).filter(([d]) => d >= cut));
};

// ---------- api.weather.gov observations -> daily max/min/precip (pure, tested) ----------
const tenthsC = (s: string) => (s[0] === '1' ? -1 : 1) * (+s.slice(1) / 10); // "1022" -> -2.2

// utcOffsetSec: the place's offset (Open-Meteo utc_offset_seconds), used to bucket obs into local days.
export function nwsDailyFromObs(features: any[], utcOffsetSec: number): Record<string, ObsDay> {
  const off = utcOffsetSec * 1000;
  const day24: Record<string, { hi: number; lo: number }> = {};
  type Acc = { temps: number[]; hours: Set<number>; hi6: number[]; lo6: number[]; routine: number; precip: number; precipBad: boolean };
  const acc: Record<string, Acc> = {};
  const get = (d: string) => (acc[d] ??= { temps: [], hours: new Set(), hi6: [], lo6: [], routine: 0, precip: 0, precipBad: false });
  const metars = features
    .map((f) => f?.properties)
    .filter((p) => p && typeof p.rawMessage === 'string' && p.rawMessage && !isNaN(Date.parse(p.timestamp)));
  // Routine (hourly) METARs share one minute past the hour; SPECIs in between repeat the hour's precip.
  const minutes: Record<number, number> = {};
  for (const p of metars) {
    const m = new Date(Date.parse(p.timestamp)).getUTCMinutes();
    minutes[m] = (minutes[m] ?? 0) + 1;
  }
  const routineMin = +(Object.entries(minutes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1);

  for (const p of metars) {
    const ts = Date.parse(p.timestamp);
    const raw: string = p.rawMessage;
    const rmk = raw.includes(' RMK ') ? raw.slice(raw.indexOf(' RMK ') + 5).split(/\s+/) : [];
    // 24-hour max/min (4snTTTsnTTT), sent with the midnight-LST METAR for the day that just ended.
    // 3h back from it is safely inside that day in standard or daylight time.
    const g4 = rmk.find((t) => /^4[01]\d{3}[01]\d{3}$/.test(t));
    if (g4) day24[ymdUtc(ts + off - 3 * 3600e3)] = { hi: cToF(tenthsC(g4.slice(1, 5))), lo: cToF(tenthsC(g4.slice(5, 9))) };

    const date = ymdUtc(ts + off);
    const a = get(date);
    const c = p.temperature?.value;
    if (typeof c === 'number') {
      a.temps.push(cToF(c));
      a.hours.add(new Date(ts + off).getUTCHours());
    }
    // 6-hour max (1snTTT) / min (2snTTT) at the synoptic hours; use them when the whole window is in this day
    const syn = Math.round(ts / 36e5) * 36e5;
    if (ymdUtc(syn - 6 * 3600e3 + 60e3 + off) === date && ymdUtc(syn - 60e3 + off) === date) {
      const g1 = rmk.find((t) => /^1[01]\d{3}$/.test(t));
      const g2 = rmk.find((t) => /^2[01]\d{3}$/.test(t));
      if (g1) a.hi6.push(cToF(tenthsC(g1.slice(1))));
      if (g2) a.lo6.push(cToF(tenthsC(g2.slice(1))));
    }
    // hourly precip (Prrrr, hundredths of an inch) from routine METARs; no group = none fell. The API
    // drops the odd hour, so calling a day dry needs 22 of its 24 routine reports; with 20+ a measured
    // amount still proves it was wet (as a lower bound). Otherwise precip is null (rain call not graded).
    if (new Date(ts).getUTCMinutes() === routineMin) {
      const pd = ymdUtc(ts - 30 * 60e3 + off); // the hour it covers
      const pa = get(pd);
      pa.routine++;
      const g = rmk.find((t) => /^P(\d{4}|\/{4})$/.test(t));
      if (g === 'P////' || rmk.includes('PNO') || !/\bAO2A?\b/.test(raw)) pa.precipBad = true;
      else if (g) pa.precip += +g.slice(1) / 100;
    }
  }

  const out: Record<string, ObsDay> = {};
  for (const [d, a] of Object.entries(acc)) {
    if (a.hours.size < 20) continue; // need readings through most of the day for a fair max/min
    out[d] = {
      hi: Math.max(...a.temps, ...a.hi6),
      lo: Math.min(...a.temps, ...a.lo6),
      precip: a.precipBad || a.routine < 20 || (a.routine < 22 && a.precip < 0.01) ? null : Math.round(a.precip * 100) / 100,
      src: 'nws',
    };
  }
  for (const [d, x] of Object.entries(day24)) out[d] = { hi: x.hi, lo: x.lo, precip: out[d]?.precip ?? null, src: 'nws24' };
  return out;
}

// ---------- live fetch ----------
type Live = { station: ObsStation; days: Record<string, ObsDay>; src: 'iem' | 'nws' };

async function stationsNear(p: Place, deadline: number): Promise<ObsStation[]> {
  const pt = await withTimeout(nwsPoint(p), OBS_TUNING.timeoutMs, 'api.weather.gov/points');
  const st = await fetchJson(pt.properties.observationStations, { ...net(deadline), headers: NWS_H });
  return ((st.features ?? []) as any[])
    .slice(0, 3)
    .map((f) => ({ id: f?.properties?.stationIdentifier, name: f?.properties?.name ?? f?.properties?.stationIdentifier }))
    .filter((s): s is ObsStation => typeof s.id === 'string');
}

const net = (deadline: number) => ({ timeoutMs: OBS_TUNING.timeoutMs, retries: OBS_TUNING.retries, backoffMs: OBS_TUNING.backoffMs, deadline });

class IemDown extends Error {}

async function iemDaily(s: ObsStation, dates: string[], deadline: number): Promise<Live | null> {
  const iemId = /^K[A-Z0-9]{3}$/.test(s.id) ? s.id.slice(1) : s.id;
  const call = async (url: string) => {
    try {
      return await fetchJson(url, net(deadline));
    } catch (e) {
      if (isRetryable(e)) throw new IemDown(String(e)); // IEM itself is struggling: stop asking it
      return null; // 4xx for this station: try the next one
    }
  };
  let network = s.network;
  if (!network) {
    const meta = await call(`${IEM}/station/${iemId}.json`);
    network = (meta?.data as any[] | undefined)?.find((x) => /_(ASOS|AWOS|DCP)$/.test(x?.network))?.network;
  }
  if (!network) return null;
  const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
  const settled = await Promise.allSettled(months.map((m) => call(`${IEM}/daily.json?station=${iemId}&network=${network}&year=${+m.slice(0, 4)}&month=${+m.slice(5, 7)}`)));
  // one month timing out still leaves the other month's days usable
  if (settled.every((x) => x.status === 'rejected')) throw (settled[0] as PromiseRejectedResult).reason;
  const days: Record<string, ObsDay> = {};
  for (const x of settled) {
    for (const r of ((x.status === 'fulfilled' ? x.value?.data : null) ?? []) as any[]) {
      if (typeof r?.date !== 'string' || (r.max_tmpf == null && r.min_tmpf == null)) continue;
      days[r.date] = { hi: r.max_tmpf ?? null, lo: r.min_tmpf ?? null, precip: r.precip ?? null, src: 'iem' };
    }
  }
  return { station: { ...s, network }, days, src: 'iem' };
}

async function nwsDaily(s: ObsStation, dates: string[], utcOffsetSec: number, deadline: number): Promise<Live | null> {
  // NWS keeps about a week; ask from the earliest graded day (or 8 days back) at local midnight
  const from = Math.max(Date.parse(`${dates[0]}T00:00:00Z`) - utcOffsetSec * 1000, Date.now() - 8 * 864e5);
  let url: string | undefined = `https://api.weather.gov/stations/${s.id}/observations?start=${new Date(from).toISOString().replace(/\.\d+Z$/, 'Z')}&limit=500`;
  const feats: any[] = [];
  for (let page = 0; url && page < OBS_TUNING.nwsPages; page++) {
    let d: any;
    try {
      d = await fetchJson(url, { ...net(deadline), headers: NWS_H });
    } catch (e) {
      if (page === 0) throw e;
      break; // keep the pages we have
    }
    const f = (d?.features ?? []) as any[];
    if (!f.length) break;
    feats.push(...f);
    url = d?.pagination?.next;
  }
  const days = nwsDailyFromObs(feats, utcOffsetSec);
  return Object.keys(days).length ? { station: s, days, src: 'nws' } : null;
}

async function fetchLive(p: Place, dates: string[], utcOffsetSec: number, known: ObsStation | undefined): Promise<Live | null> {
  let stations: ObsStation[] = [];
  try {
    stations = await stationsNear(p, Date.now() + OBS_TUNING.phaseBudgetMs);
  } catch {
    // NWS /points or /stations down (or outside the US): fall back to the station we used last time
  }
  if (known) stations = [{ ...known }, ...stations.filter((s) => s.id !== known.id)].slice(0, 3);
  if (!stations.length) return null;

  // IEM first: official daily summaries for the whole window
  const iemDeadline = Date.now() + OBS_TUNING.phaseBudgetMs;
  let partial: Live | null = null; // IEM answered for a station but with too few days (e.g. one month timed out)
  try {
    for (const s of stations) {
      const live = await iemDaily(s, dates, iemDeadline);
      const n = live ? dates.filter((d) => live.days[d]).length : 0;
      if (live && n >= OBS_TUNING.minDays) return live;
      if (live && n && !partial) partial = live;
    }
  } catch {
    // IemDown: fall through to NWS
  }
  // NWS station observations for the most recent week (same station as any partial IEM data)
  const nwsDeadline = Date.now() + OBS_TUNING.phaseBudgetMs;
  for (const s of partial ? [partial.station] : stations.slice(0, 2)) {
    try {
      const live = await nwsDaily(s, dates, utcOffsetSec, nwsDeadline);
      if (live) return partial ? { station: partial.station, days: mergeDays(live.days, partial.days), src: 'iem' } : live;
    } catch {}
  }
  return partial;
}

function toTruth(c: ObsCache, u: Units, dates: string[], via: StationTruth['via']): StationTruth | null {
  const byDate: StationTruth['byDate'] = new Map();
  let derived = false;
  for (const d of dates) {
    const x = c.days[d];
    if (!x) continue;
    if (x.src !== 'iem') derived = true;
    byDate.set(d, { hi: x.hi == null ? null : fToU(x.hi, u), lo: x.lo == null ? null : fToU(x.lo, u), precip: x.precip == null ? null : inToU(x.precip, u) });
  }
  if (byDate.size < OBS_TUNING.minDays) return null;
  const notes = [derived ? 'recent days from NWS observations' : '', via === 'stale-cache' ? 'saved on this device, live obs unavailable' : ''].filter(Boolean);
  return { label: `${c.station.name} (${c.station.id}) official daily obs${notes.length ? ` (${notes.join('; ')})` : ''}`, estimated: false, byDate, via };
}

// dates: the completed local days being graded (oldest first). Never throws.
export async function fetchStationDaily(p: Place, u: Units, dates: string[], utcOffsetSec: number): Promise<StationTruth | null> {
  if (!dates.length) return null;
  const now = Date.now();
  const cache = await loadObsCache(p, now);
  const yesterday = dates[dates.length - 1];
  if (cache && now - cache.fetchedAt < OBS_TUNING.freshMs && cache.days[yesterday]) {
    const t = toTruth(cache, u, dates, 'cache');
    if (t) return t;
  }
  let live: Live | null = null;
  try {
    live = await fetchLive(p, dates, utcOffsetSec, cache?.station);
  } catch {}
  if (!live) return cache ? toTruth(cache, u, dates, 'stale-cache') : null;
  // a different station's history doesn't mix with this one's
  const base = cache && cache.station.id === live.station.id ? cache.days : {};
  const next: ObsCache = { v: 1, station: live.station, fetchedAt: now, days: prune(mergeDays(base, live.days), now) };
  AsyncStorage.setItem(obsCacheKey(p), JSON.stringify(next)).catch(() => {});
  return toTruth(next, u, dates, 'live');
}
