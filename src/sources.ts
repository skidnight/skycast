// Data sources. Everything here is free and keyless:
//  - Open-Meteo: one call returns several independent NWP models (ECMWF, GFS, ICON, GEM)
//  - NWS (api.weather.gov): official US forecast, used as an extra source when in the US
//  - RainViewer: radar tile frames (see Radar.tsx)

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

async function getJson(url: string, headers?: Record<string, string>) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

export async function fetchOpenMeteo(p: Place, u: Units): Promise<SourceForecast[]> {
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
  const d = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`);
  return MODELS.map((m) => {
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
    return { id: m.id, name: m.name, daily, hourly };
  });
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

export async function fetchNws(p: Place, u: Units): Promise<SourceForecast | null> {
  const h = { Accept: 'application/geo+json' };
  try {
    const pt = await getJson(`https://api.weather.gov/points/${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, h);
    const fc = await getJson(pt.properties.forecast, h);
    const byDate: Record<string, DailyPoint> = {};
    const text: Record<string, string> = {};
    for (const per of fc.properties.periods as any[]) {
      const date = (per.startTime as string).slice(0, 10);
      let t: number = per.temperature;
      if (u.temp === 'C' && per.temperatureUnit === 'F') t = ((t - 32) * 5) / 9;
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
    return { id: 'nws', name: 'NWS (official)', daily: Object.values(byDate), hourly: [], text };
  } catch {
    return null; // outside the US or NWS down; the models still work
  }
}

export async function searchPlaces(name: string): Promise<Place[]> {
  if (name.trim().length < 2) return [];
  const d = await getJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=6&language=en`,
  );
  return (d.results ?? []).map((r: any) => ({
    name: r.name,
    lat: r.latitude,
    lon: r.longitude,
    country: r.country_code,
    admin1: r.admin1,
  }));
}

export async function fetchAll(p: Place, u: Units): Promise<SourceForecast[]> {
  const [models, nws] = await Promise.all([fetchOpenMeteo(p, u), fetchNws(p, u)]);
  return nws ? [...models, nws] : models;
}
