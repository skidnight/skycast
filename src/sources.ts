// Data sources. Everything here is free and keyless (Open-Meteo optionally keyed, see openMeteoUrl):
//  - Open-Meteo: one call returns several independent NWP models (ECMWF, GFS, ICON, GEM)
//  - NWS (api.weather.gov): official US forecast, used as an extra source when in the US
//  - MET Norway (api.met.no): Norwegian Met Institute model, global coverage
//  - RainViewer / IEM: radar tile frames (see Radar.tsx)
// Optional keyed sources, enabled only when the key is set at build time:
//  - Pirate Weather: EXPO_PUBLIC_PIRATE_WEATHER_KEY
//  - Tomorrow.io:    EXPO_PUBLIC_TOMORROW_KEY
// Every native request sends SkyCast's identifying User-Agent (userAgent.ts, added in http.ts). Open-Meteo
// calls go through openMeteoGate.ts, which backs off after a refusal; fetchForecast() then builds the
// forecast from the other sources.
import { fetchJson } from './http';
import { activeCooldown, knownUtcOffset, openMeteoJson, openMeteoStatus, rememberUtcOffset, type OpenMeteoStatus } from './openMeteoGate';

export type Units = { temp: 'F' | 'C' };

export type DailyPoint = {
  date: string; // YYYY-MM-DD
  hi: number | null;
  lo: number | null;
  pop: number | null; // precip probability %
  precip: number | null; // inches or mm
  wind: number | null;
  code: number | null; // WMO weather code
};

export type HourlyPoint = {
  time: string; // ISO local
  temp: number | null;
  pop: number | null;
  code: number | null;
};

export type SourceForecast = {
  id: string;
  name: string;
  daily: DailyPoint[];
  hourly: HourlyPoint[];
  text?: Record<string, string>; // date -> narrative (NWS)
  utcOffset?: number; // place's UTC offset in seconds (set on Open-Meteo model sources and NWS; dates/times above are local)
};

export type Place = { name: string; lat: number; lon: number; country?: string; admin1?: string };

export const MODELS: { id: string; name: string }[] = [
  { id: 'ecmwf_ifs025', name: 'ECMWF' },
  { id: 'gfs_seamless', name: 'GFS (NOAA)' },
  { id: 'icon_seamless', name: 'ICON (DWD)' },
  { id: 'gem_seamless', name: 'GEM (Canada)' },
];

const DAILY_VARS = [
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_probability_max',
  'precipitation_sum',
  'wind_speed_10m_max',
  'weather_code',
];
const HOURLY_VARS = ['temperature_2m', 'precipitation_probability', 'weather_code'];

// Open-Meteo's free hosts are for non-commercial use only. With a commercial plan, set
// EXPO_PUBLIC_OPEN_METEO_API_KEY at build time: every Open-Meteo call then goes to the matching
// "customer-" host (customer-api, customer-previous-runs-api, customer-geocoding-api) with &apikey=.
// Unset = exactly today's free URLs. Note the key ships inside the app bundle (no backend by design).
const OPEN_METEO_KEY = process.env.EXPO_PUBLIC_OPEN_METEO_API_KEY;
export function openMeteoUrl(url: string, key: string | undefined = OPEN_METEO_KEY): string {
  if (!key) return url;
  const m = url.match(/^https:\/\/([a-z-]+)\.open-meteo\.com(\/.*)$/);
  if (!m) return url;
  const host = m[1].startsWith('customer-') ? m[1] : `customer-${m[1]}`;
  return `https://${host}.open-meteo.com${m[2]}${m[2].includes('?') ? '&' : '?'}apikey=${encodeURIComponent(key)}`;
}

// Plain GET + JSON for the non-Open-Meteo sources: the shared User-Agent on native (http.ts), and a timeout
// so one stalled provider can't hold up the whole forecast. No retry. Throws HttpError on a non-2xx.
export function getJson(url: string, headers?: Record<string, string>): Promise<any> {
  return fetchJson(url, { headers, timeoutMs: 20000, retries: 0 });
}

// --- unit helpers (keyless sources mostly return metric) ---
const cToU = (c: number, u: Units) => (u.temp === 'F' ? (c * 9) / 5 + 32 : c);
const msToU = (ms: number, u: Units) => (u.temp === 'F' ? ms * 2.23694 : ms * 3.6);
const mmToU = (mm: number, u: Units) => (u.temp === 'F' ? mm / 25.4 : mm);
const pad = (n: number) => String(n).padStart(2, '0');
// UTC ISO -> local wall-clock "YYYY-MM-DDTHH:00" for a fixed UTC offset (matches Open-Meteo's timezone=auto format)
export function localHour(isoUtc: string, offsetSec: number): string {
  const d = new Date(new Date(isoUtc).getTime() + offsetSec * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:00`;
}

export async function fetchOpenMeteo(p: Place, u: Units): Promise<{ sources: SourceForecast[]; utcOffset: number }> {
  const q = new URLSearchParams({
    latitude: String(p.lat),
    longitude: String(p.lon),
    daily: DAILY_VARS.join(','),
    hourly: HOURLY_VARS.join(','),
    models: MODELS.map((m) => m.id).join(','),
    forecast_days: '10',
    timezone: 'auto',
    temperature_unit: u.temp === 'F' ? 'fahrenheit' : 'celsius',
    wind_speed_unit: u.temp === 'F' ? 'mph' : 'kmh',
    precipitation_unit: u.temp === 'F' ? 'inch' : 'mm',
  });
  // bounded: if Open-Meteo stalls, the other sources are shown after ~15 s instead of waiting it out
  const d = await openMeteoJson(openMeteoUrl(`https://api.open-meteo.com/v1/forecast?${q}`), { timeoutMs: 10000, retries: 1, deadline: Date.now() + 15000 });
  if (typeof d?.utc_offset_seconds === 'number') rememberUtcOffset(p.lat, p.lon, d.utc_offset_seconds).catch(() => {});
  const sources = MODELS.map((m) => {
    const dv = (k: string) => (d.daily[`${k}_${m.id}`] ?? []) as (number | null)[];
    const hv = (k: string) => (d.hourly[`${k}_${m.id}`] ?? []) as (number | null)[];
    const daily: DailyPoint[] = (d.daily.time as string[]).map((date, i) => ({
      date,
      hi: dv('temperature_2m_max')[i] ?? null,
      lo: dv('temperature_2m_min')[i] ?? null,
      pop: dv('precipitation_probability_max')[i] ?? null,
      precip: dv('precipitation_sum')[i] ?? null,
      wind: dv('wind_speed_10m_max')[i] ?? null,
      code: dv('weather_code')[i] ?? null,
    }));
    const hourly: HourlyPoint[] = (d.hourly.time as string[]).map((time, i) => ({
      time,
      temp: hv('temperature_2m')[i] ?? null,
      pop: hv('precipitation_probability')[i] ?? null,
      code: hv('weather_code')[i] ?? null,
    }));
    return { id: m.id, name: m.name, daily, hourly, utcOffset: (d.utc_offset_seconds as number) ?? 0 };
  });
  return { sources, utcOffset: (d.utc_offset_seconds as number) ?? 0 };
}

// NWS text forecast -> rough WMO code so it can vote in the consensus
function nwsToCode(s: string): number {
  const t = s.toLowerCase();
  if (t.includes('thunder')) return 95;
  if (t.includes('snow') || t.includes('flurr')) return 73;
  if (t.includes('sleet') || t.includes('freezing')) return 66;
  if (t.includes('rain') || t.includes('shower')) return 63;
  if (t.includes('drizzle')) return 53;
  if (t.includes('fog')) return 45;
  if (t.includes('mostly cloudy') || t.includes('overcast') || t === 'cloudy') return 3;
  if (t.includes('partly')) return 2;
  if (t.includes('mostly sunny') || t.includes('mostly clear')) return 1;
  if (t.includes('sunny') || t.includes('clear')) return 0;
  return 3;
}

// api.weather.gov wants GeoJSON and an identifying User-Agent. The UA (with our contact address) is added to
// every native request by http.ts; browsers don't let pages set it, so web requests identify by Origin.
export const NWS_H: Record<string, string> = { Accept: 'application/geo+json' };
const pointsCache = new Map<string, Promise<any>>();
// /points lookup is shared by the forecast, alerts and verification code, so cache it per location
export function nwsPoint(p: Place): Promise<any> {
  const k = `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  if (!pointsCache.has(k)) {
    const pr = getJson(`https://api.weather.gov/points/${k}`, NWS_H);
    pr.catch(() => pointsCache.delete(k));
    pointsCache.set(k, pr);
  }
  return pointsCache.get(k)!;
}

// "2026-12-30T06:00:00-05:00" -> -18000 (seconds); null when the string has no offset
export function isoOffsetSec(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  if (/Z$/.test(s)) return 0;
  const m = s.match(/([+-])(\d{2}):?(\d{2})$/);
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 3600 + +m[3] * 60) : null;
}

const nwsTemp = (per: any, u: Units): number => {
  const t: number = per.temperature;
  if (u.temp === 'C' && per.temperatureUnit === 'F') return ((t - 32) * 5) / 9;
  if (u.temp === 'F' && per.temperatureUnit === 'C') return (t * 9) / 5 + 32;
  return t;
};

// NWS hourly forecast -> hourly points in the place's local time (the startTime offset is the place's).
export function parseNwsHourly(fc: any, u: Units): HourlyPoint[] {
  return ((fc?.properties?.periods ?? []) as any[])
    .filter((per) => typeof per?.startTime === 'string' && typeof per.temperature === 'number')
    .map((per) => ({
      time: `${(per.startTime as string).slice(0, 13)}:00`,
      temp: nwsTemp(per, u),
      pop: per.probabilityOfPrecipitation?.value ?? null,
      code: per.shortForecast ? nwsToCode(per.shortForecast) : null,
    }));
}

// Only fetched when the Open-Meteo models are missing, so the hour-by-hour strip and the widget's "now"
// temperature still have something to show. [] on any failure.
export async function fetchNwsHourly(p: Place, u: Units): Promise<HourlyPoint[]> {
  try {
    const pt = await nwsPoint(p);
    return parseNwsHourly(await getJson(pt.properties.forecastHourly, NWS_H), u);
  } catch {
    return [];
  }
}

export async function fetchNws(p: Place, u: Units): Promise<SourceForecast | null> {
  const h = NWS_H;
  try {
    const pt = await nwsPoint(p);
    const fc = await getJson(pt.properties.forecast, h);
    const byDate: Record<string, DailyPoint> = {};
    const text: Record<string, string> = {};
    for (const per of fc.properties.periods as any[]) {
      const date = (per.startTime as string).slice(0, 10);
      const t = nwsTemp(per, u);
      const pop = per.probabilityOfPrecipitation?.value ?? null;
      const row = (byDate[date] ??= { date, hi: null, lo: null, pop: null, precip: null, wind: null, code: null });
      if (per.isDaytime) {
        row.hi = t;
        row.code = nwsToCode(per.shortForecast);
        text[date] = per.detailedForecast;
      } else {
        row.lo = t;
        if (row.code == null) row.code = nwsToCode(per.shortForecast);
      }
      if (pop != null) row.pop = Math.max(row.pop ?? 0, pop);
    }
    const utcOffset = isoOffsetSec(fc.properties.periods?.[0]?.startTime);
    return { id: 'nws', name: 'NWS (official)', daily: Object.values(byDate), hourly: [], text, ...(utcOffset == null ? {} : { utcOffset }) };
  } catch {
    return null; // outside the US or NWS down; the models still work
  }
}

export async function searchPlaces(name: string): Promise<Place[]> {
  if (name.trim().length < 2) return [];
  // throws OpenMeteoUnavailable / HttpError when Open-Meteo refuses; placeSearch.ts falls back from there
  const d = await openMeteoJson(
    openMeteoUrl(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=6&language=en`),
    { timeoutMs: 8000, retries: 1 },
  );
  return (d.results ?? []).map((r: any) => ({
    name: r.name,
    lat: r.latitude,
    lon: r.longitude,
    country: r.country_code,
    admin1: r.admin1,
  }));
}

// ---------------- MET Norway ----------------
// symbol_code (e.g. "lightrainshowers_day") -> WMO code
export function metSymbolToCode(sym: string | undefined): number | null {
  if (!sym) return null;
  const t = sym.replace(/_(day|night|polartwilight)$/, '');
  if (t.includes('thunder')) return 95;
  const heavy = t.startsWith('heavy'), light = t.startsWith('light');
  if (t.includes('sleet')) return 66;
  if (t.includes('snow')) return t.includes('showers') ? (heavy ? 86 : 85) : heavy ? 75 : light ? 71 : 73;
  if (t.includes('rain')) return t.includes('showers') ? (heavy ? 82 : light ? 80 : 81) : heavy ? 65 : light ? 61 : 63;
  if (t === 'fog') return 45;
  if (t === 'cloudy') return 3;
  if (t === 'partlycloudy') return 2;
  if (t === 'fair') return 1;
  if (t === 'clearsky') return 0;
  return 3;
}

// opts.partialToday: also keep today when only the rest of it is left (the series starts at the current
// hour). Used when the Open-Meteo models are missing, so the forecast still starts at today: the high only
// while the afternoon is still ahead, the low only before the early morning has passed.
export function parseMetNo(d: any, u: Units, offsetSec: number, opts: { partialToday?: boolean } = {}): SourceForecast {
  const ts: any[] = d.properties.timeseries;
  const hourly: HourlyPoint[] = [];
  const byDate: Record<string, { temps: number[]; hours: number[]; precip: number; wind: number[]; codes: { h: number; c: number }[] }> = {};
  for (const e of ts) {
    const time = localHour(e.time, offsetSec);
    const date = time.slice(0, 10);
    const hr = Number(time.slice(11, 13));
    const det = e.data.instant.details;
    const n1 = e.data.next_1_hours, n6 = e.data.next_6_hours;
    const code = metSymbolToCode(n1?.summary?.symbol_code ?? n6?.summary?.symbol_code);
    const b = (byDate[date] ??= { temps: [], hours: [], precip: 0, wind: [], codes: [] });
    if (det.air_temperature != null) { b.temps.push(cToU(det.air_temperature, u)); b.hours.push(hr); }
    if (det.wind_speed != null) b.wind.push(msToU(det.wind_speed, u));
    if (n1) b.precip += n1.details?.precipitation_amount ?? 0;
    else if (n6) b.precip += n6.details?.precipitation_amount ?? 0;
    if (code != null) b.codes.push({ h: hr, c: code });
    if (n1 && det.air_temperature != null) hourly.push({ time, temp: cToU(det.air_temperature, u), pop: null, code });
  }
  const full = (b: { hours: number[] }) => b.hours.length > 0 && Math.min(...b.hours) <= 7 && Math.max(...b.hours) >= 15;
  const daily: DailyPoint[] = Object.entries(byDate)
    // need data across the day (morning through afternoon) for a fair high/low
    .filter(([, b], i) => full(b) || (opts.partialToday && i === 0 && b.hours.length > 0))
    .map(([date, b]) => {
      const noon = [...b.codes].sort((x, y) => Math.abs(x.h - 13) - Math.abs(y.h - 13))[0];
      const first = Math.min(...b.hours);
      return {
        date,
        hi: full(b) || first <= 15 ? Math.max(...b.temps) : null,
        lo: full(b) || first <= 7 ? Math.min(...b.temps) : null,
        pop: null, // MET's global product has no precip probability
        precip: mmToU(b.precip, u),
        wind: b.wind.length ? Math.max(...b.wind) : null,
        code: noon?.c ?? null,
      };
    });
  return { id: 'metno', name: 'MET Norway', daily, hourly };
}

// Foreground only: MET Norway's terms say apps must not fetch while they aren't in use, so the background
// refresh (widgets, alerts) never calls it.
export async function fetchMetNoRaw(p: Place): Promise<any | null> {
  try {
    // api.met.no wants <= 4 decimals and an identifying User-Agent (native: http.ts; web: the browser's Origin)
    return await getJson(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${p.lat.toFixed(4)}&lon=${p.lon.toFixed(4)}`);
  } catch {
    return null;
  }
}

// ---------------- Pirate Weather (optional, needs key) ----------------
const PIRATE_KEY = process.env.EXPO_PUBLIC_PIRATE_WEATHER_KEY;
const pirateIcon: Record<string, number> = {
  'clear-day': 0, 'clear-night': 0, 'partly-cloudy-day': 2, 'partly-cloudy-night': 2, cloudy: 3, fog: 45,
  wind: 3, rain: 63, sleet: 66, snow: 73, thunderstorm: 95, hail: 96,
};
export function parsePirate(d: any, u: Units, offsetSec: number): SourceForecast {
  const loc = (unix: number) => localHour(new Date(unix * 1000).toISOString(), offsetSec);
  const daily: DailyPoint[] = (d.daily?.data ?? []).map((x: any) => ({
    date: loc(x.time + 12 * 3600).slice(0, 10),
    hi: x.temperatureHigh ?? x.temperatureMax ?? null,
    lo: x.temperatureLow ?? x.temperatureMin ?? null,
    pop: x.precipProbability != null ? Math.round(x.precipProbability * 100) : null,
    precip: x.precipAccumulation != null ? (u.temp === 'F' ? x.precipAccumulation : x.precipAccumulation * 10) : null,
    wind: x.windGust ?? x.windSpeed ?? null,
    code: pirateIcon[x.icon] ?? null,
  }));
  const hourly: HourlyPoint[] = (d.hourly?.data ?? []).map((x: any) => ({
    time: loc(x.time),
    temp: x.temperature ?? null,
    pop: x.precipProbability != null ? Math.round(x.precipProbability * 100) : null,
    code: pirateIcon[x.icon] ?? null,
  }));
  return { id: 'pirate', name: 'Pirate Weather', daily, hourly };
}
async function fetchPirateRaw(p: Place, u: Units): Promise<any | null> {
  if (!PIRATE_KEY) return null;
  try {
    // units: us = F/mph/in, ca = C/kmh/cm
    return await getJson(`https://api.pirateweather.net/forecast/${PIRATE_KEY}/${p.lat},${p.lon}?units=${u.temp === 'F' ? 'us' : 'ca'}&exclude=minutely,alerts`);
  } catch {
    return null;
  }
}

// ---------------- Tomorrow.io (optional, needs key) ----------------
const TOMORROW_KEY = process.env.EXPO_PUBLIC_TOMORROW_KEY;
// Tomorrow.io weatherCode -> WMO
export function tomorrowToWmo(c: number | null | undefined): number | null {
  if (c == null) return null;
  if (c === 1000 || c === 1100) return c === 1000 ? 0 : 1;
  if (c === 1101) return 2;
  if (c === 1102 || c === 1001) return 3;
  if (c === 2000 || c === 2100) return 45;
  if (c === 4000) return 53;
  if (c === 4200) return 61;
  if (c === 4001) return 63;
  if (c === 4201) return 65;
  if (c >= 5000 && c < 6000) return c === 5101 ? 75 : c === 5100 ? 71 : 73;
  if (c >= 6000 && c < 7000) return 66;
  if (c >= 7000 && c < 8000) return 66;
  if (c === 8000) return 95;
  return 3;
}
export function parseTomorrow(d: any, u: Units, offsetSec: number): SourceForecast {
  const daily: DailyPoint[] = (d.timelines?.daily ?? []).map((x: any) => {
    const v = x.values;
    return {
      date: localHour(new Date(new Date(x.time).getTime() + 12 * 3600e3).toISOString(), offsetSec).slice(0, 10),
      hi: v.temperatureMax ?? null,
      lo: v.temperatureMin ?? null,
      pop: v.precipitationProbabilityMax ?? null,
      precip: (v.rainAccumulationSum ?? 0) + (v.sleetAccumulationLweSum ?? 0) + (v.snowAccumulationLweSum ?? 0),
      wind: v.windSpeedMax ?? null,
      code: tomorrowToWmo(v.weatherCodeMax),
    };
  });
  const hourly: HourlyPoint[] = (d.timelines?.hourly ?? []).map((x: any) => ({
    time: localHour(x.time, offsetSec),
    temp: x.values.temperature ?? null,
    pop: x.values.precipitationProbability ?? null,
    code: tomorrowToWmo(x.values.weatherCode),
  }));
  return { id: 'tomorrow', name: 'Tomorrow.io', daily, hourly };
}
async function fetchTomorrowRaw(p: Place, u: Units): Promise<any | null> {
  if (!TOMORROW_KEY) return null;
  try {
    return await getJson(
      `https://api.tomorrow.io/v4/weather/forecast?location=${p.lat},${p.lon}&units=${u.temp === 'F' ? 'imperial' : 'metric'}&apikey=${TOMORROW_KEY}`,
    );
  } catch {
    return null;
  }
}

export const OPTIONAL_SOURCES = [
  { name: 'Pirate Weather', enabled: !!PIRATE_KEY, env: 'EXPO_PUBLIC_PIRATE_WEATHER_KEY' },
  { name: 'Tomorrow.io', enabled: !!TOMORROW_KEY, env: 'EXPO_PUBLIC_TOMORROW_KEY' },
];

// Never fetched by the background refresh (see fetchForecast).
export const FOREGROUND_ONLY = new Set(['metno']);

const SHORT_NAMES: Record<string, string> = { nws: 'NWS', metno: 'MET Norway', pirate: 'Pirate Weather', tomorrow: 'Tomorrow.io' };
export const shortSourceName = (s: Pick<SourceForecast, 'id' | 'name'>) => SHORT_NAMES[s.id] ?? s.name;
export const isModelSource = (s: Pick<SourceForecast, 'id'>) => MODELS.some((m) => m.id === s.id);

export type ForecastBundle = {
  sources: SourceForecast[];
  openMeteo: OpenMeteoStatus; // ok, or why the four models are missing from `sources`
  utcOffset: number; // the place's UTC offset used to place the UTC-based sources in local days/hours
};

// Thrown when no source at all answered.
export class NoForecastError extends Error {
  openMeteo: OpenMeteoStatus;
  constructor(status: OpenMeteoStatus) {
    super(
      status.ok || status.kind === 'failed'
        ? "Couldn't reach any forecast source. Check your connection and pull down to try again."
        : 'Model forecasts (Open-Meteo) are unavailable right now and no other source answered for this place. Pull down to try again.',
    );
    this.name = 'NoForecastError';
    this.openMeteo = status;
  }
}

// The place's UTC offset when Open-Meteo (which normally supplies it) is missing: NWS's own timestamps,
// Pirate Weather's offset, the device's zone for "Current location", the last offset Open-Meteo gave for
// this place, and finally a longitude estimate.
async function fallbackOffset(p: Place, nws: SourceForecast | null, pirate: any | null): Promise<number> {
  if (typeof nws?.utcOffset === 'number') return nws.utcOffset;
  if (typeof pirate?.offset === 'number') return Math.round(pirate.offset * 3600);
  if (p.name === 'Current location') return -new Date().getTimezoneOffset() * 60;
  return (await knownUtcOffset(p.lat, p.lon).catch(() => null)) ?? Math.round(p.lon / 15) * 3600;
}

// Everything the forecast screen (and widget) needs. Open-Meteo's four models are the core; when Open-Meteo
// refuses, is paused after a refusal (openMeteoGate.ts) or keeps failing, the forecast is built from the
// other sources instead and `openMeteo` says why. Throws NoForecastError only if nothing answered.
// opts.background (widget/alert refresh): MET Norway isn't called, per its terms; in the US NWS still is.
export async function fetchForecast(p: Place, u: Units, opts: { background?: boolean } = {}): Promise<ForecastBundle> {
  const [om, nws, met, pirate, tmrw] = await Promise.all([
    fetchOpenMeteo(p, u).then(
      (r) => ({ ok: true as const, ...r }),
      (e: unknown) => ({ ok: false as const, e }),
    ),
    fetchNws(p, u),
    opts.background ? Promise.resolve(null) : fetchMetNoRaw(p),
    fetchPirateRaw(p, u),
    fetchTomorrowRaw(p, u),
  ]);
  const status: OpenMeteoStatus = om.ok ? { ok: true } : openMeteoStatus(om.e, await activeCooldown());
  // without the models, NWS's hourly forecast keeps the hour-by-hour strip and the widget's "now" going
  if (!om.ok && nws) nws.hourly = await fetchNwsHourly(p, u);
  const off = om.ok ? om.utcOffset : await fallbackOffset(p, nws, pirate);
  const out: SourceForecast[] = om.ok ? [...om.sources] : [];
  const safe = (f: () => SourceForecast) => {
    try {
      const s = f();
      if (s.daily.length) out.push(s);
    } catch {}
  };
  if (met) safe(() => parseMetNo(met, u, off, { partialToday: !om.ok }));
  if (pirate) safe(() => parsePirate(pirate, u, off));
  if (tmrw) safe(() => parseTomorrow(tmrw, u, off));
  if (nws) out.push(nws);
  if (!out.length) throw new NoForecastError(status);
  return { sources: out, openMeteo: status, utcOffset: off };
}

export async function fetchAll(p: Place, u: Units, opts: { background?: boolean } = {}): Promise<SourceForecast[]> {
  return (await fetchForecast(p, u, opts)).sources;
}
