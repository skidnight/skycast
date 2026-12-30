// Fake provider responses (Open-Meteo, NWS, MET Norway) and a fetch double that records each request's
// headers, for the User-Agent and Open-Meteo fallback tests. Not a test file itself.
import { MODELS } from '../sources';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
// "YYYY-MM-DDTHH:00:00-05:00" for a UTC instant at a fixed offset
const isoAt = (ms: number, off: number) => {
  const d = new Date(ms + off * 1000);
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${ymd(ms + off * 1000)}T${pad(d.getUTCHours())}:00:00${sign}${pad(Math.floor(a / 3600))}:${pad((a % 3600) / 60)}`;
};
const temp = (ms: number, off: number, base: number) => base + 8 * Math.sin(((((ms + off * 1000) / 36e5) % 24) - 9) * (Math.PI / 12)); // peaks mid-afternoon

// Open-Meteo multi-model forecast (timezone=auto) starting at the place's today.
export function openMeteoForecast(now: number, off: number) {
  const today = ymd(now + off * 1000);
  const t0 = Date.parse(`${today}T00:00:00Z`);
  const dates = Array.from({ length: 10 }, (_, i) => ymd(t0 + i * 864e5));
  const hours = Array.from({ length: 240 }, (_, i) => new Date(t0 + i * 36e5).toISOString().slice(0, 16));
  const daily: Record<string, any[]> = { time: dates };
  const hourly: Record<string, any[]> = { time: hours };
  MODELS.forEach((m, k) => {
    daily[`temperature_2m_max_${m.id}`] = dates.map(() => 44 + k);
    daily[`temperature_2m_min_${m.id}`] = dates.map(() => 30 + k);
    daily[`precipitation_probability_max_${m.id}`] = dates.map(() => 20);
    daily[`precipitation_sum_${m.id}`] = dates.map(() => 0);
    daily[`wind_speed_10m_max_${m.id}`] = dates.map(() => 10);
    daily[`weather_code_${m.id}`] = dates.map(() => 2);
    hourly[`temperature_2m_${m.id}`] = hours.map((_, i) => 37 + k + 7 * Math.sin(((i % 24) - 9) * (Math.PI / 12)));
    hourly[`precipitation_probability_${m.id}`] = hours.map(() => 20);
    hourly[`weather_code_${m.id}`] = hours.map(() => 2);
  });
  return { utc_offset_seconds: off, daily, hourly };
}

// MET Norway Locationforecast compact (°C, UTC): hourly steps for 60 h from now, then 6-hourly to ~9 days.
export function metNoCompact(now: number, off: number) {
  const start = Math.floor(now / 36e5) * 36e5;
  const timeseries: any[] = [];
  for (let h = 0; h < 9 * 24; h += h < 60 ? 1 : 6) {
    const ms = start + h * 36e5;
    const step = h < 60 ? 'next_1_hours' : 'next_6_hours';
    timeseries.push({
      time: new Date(ms).toISOString().replace('.000', ''),
      data: {
        instant: { details: { air_temperature: Math.round(((temp(ms, off, 40) - 32) * 5) / 9 * 10) / 10, wind_speed: 3 } },
        [step]: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } },
      },
    });
  }
  return { properties: { timeseries } };
}

// NWS /gridpoints forecast: 14 day/night periods from today 06:00 local (°F).
export function nwsForecast(now: number, off: number) {
  const today = ymd(now + off * 1000);
  const t6 = Date.parse(`${today}T06:00:00Z`) - off * 1000;
  const periods = Array.from({ length: 14 }, (_, i) => {
    const day = i % 2 === 0;
    return {
      startTime: isoAt(t6 + i * 12 * 36e5, off),
      isDaytime: day,
      temperature: day ? 45 : 31,
      temperatureUnit: 'F',
      shortForecast: day ? 'Partly Sunny' : 'Mostly Cloudy',
      detailedForecast: day ? 'Partly sunny, with a high near 45.' : 'Mostly cloudy, with a low around 31.',
      probabilityOfPrecipitation: { value: 10 },
    };
  });
  return { properties: { periods } };
}

// NWS /forecast/hourly: 156 hourly periods from the current hour.
export function nwsHourly(now: number, off: number) {
  const start = Math.floor(now / 36e5) * 36e5;
  const periods = Array.from({ length: 156 }, (_, i) => {
    const ms = start + i * 36e5;
    return { startTime: isoAt(ms, off), temperature: Math.round(temp(ms, off, 38)), temperatureUnit: 'F', shortForecast: 'Cloudy', probabilityOfPrecipitation: { value: 10 } };
  });
  return { properties: { periods } };
}

export const NWS_POINT = {
  properties: {
    forecast: 'https://api.weather.gov/gridpoints/IND/58,69/forecast',
    forecastHourly: 'https://api.weather.gov/gridpoints/IND/58,69/forecast/hourly',
    observationStations: 'https://api.weather.gov/gridpoints/IND/58,69/stations',
  },
};

export type Reply = number | 'hang' | 'neterr' | { status: number; body: any } | { body: any };
export type Call = { url: string; headers: Record<string, string> | undefined };

// fetch double: the first route whose regex matches answers; unmatched URLs get 404. Records headers.
export function providerFetch(routes: [RegExp, Reply | ((url: string) => Reply)][]) {
  const calls: Call[] = [];
  globalThis.fetch = jest.fn(async (input: any, init?: any) => {
    const url = String(input);
    calls.push({ url, headers: init?.headers });
    const hit = routes.find(([re]) => re.test(url));
    const r = hit ? (typeof hit[1] === 'function' ? hit[1](url) : hit[1]) : 404;
    if (r === 'hang') return new Promise<never>(() => {});
    if (r === 'neterr') throw new TypeError('Network request failed');
    if (typeof r === 'number') return { ok: r >= 200 && r < 300, status: r, json: async () => ({}) };
    const status = 'status' in r ? r.status : 200;
    return { ok: status >= 200 && status < 300, status, json: async () => r.body };
  }) as any;
  return calls;
}

export const OM_DAILY_LIMIT = { status: 429, body: { error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' } };
export const OM_FORECAST = /^https:\/\/api\.open-meteo\.com\/v1\/forecast/;
export const OM_GEOCODING = /^https:\/\/geocoding-api\.open-meteo\.com\//;
export const MET = /^https:\/\/api\.met\.no\//;
export const NWS_POINTS = /^https:\/\/api\.weather\.gov\/points\//;
export const NWS_FORECAST = /\/forecast$/;
export const NWS_HOURLY = /\/forecast\/hourly$/;
