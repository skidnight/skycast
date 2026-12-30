// Fixture builders for the on-device track record tests (no network). Not a test file itself.
import { MODELS, type DailyPoint, type HourlyPoint, type SourceForecast } from '../sources';
import { addDays } from '../trackRecord/snapshots';
import { diurnal } from './forecast';

export const EST = -5 * 3600;
// model id -> how far that model runs from the "base" forecast (so the weighted median isn't trivial)
export const MODEL_OFF: Record<string, number> = { ecmwf_ifs025: 0, gfs_seamless: 1.5, icon_seamless: -1, gem_seamless: 3 };
// base forecast high/low for a target date, as forecast `lead` days ahead
export const baseHi = (date: string, lead: number) => 40 + (+date.slice(8, 10) % 3) - (lead === 3 ? 1 : 0);
export const baseLo = (date: string) => 25 + (+date.slice(8, 10) % 2);
export const basePrecip = (date: string, id: string) => (+date.slice(8, 10) % 4 === 0 && id !== 'gem_seamless' ? 0.12 : 0);

// What fetchAll returns when the forecast is fetched on place-local date `on`: the four Open-Meteo models
// (10 days, hourly) plus an NWS-like source without hourly data.
export function forecastFetchedOn(on: string, opts: { off?: number; models?: string[]; unit?: 'F' | 'C' } = {}): SourceForecast[] {
  const ids = opts.models ?? MODELS.map((m) => m.id);
  const conv = (f: number) => (opts.unit === 'C' ? ((f - 32) * 5) / 9 : f);
  const convP = (x: number) => (opts.unit === 'C' ? x * 25.4 : x);
  const dates = Array.from({ length: 10 }, (_, i) => addDays(on, i));
  const models = MODELS.filter((m) => ids.includes(m.id)).map((m) => {
    const lead = (d: string) => Math.round((Date.parse(d) - Date.parse(on)) / 864e5);
    const hourly: HourlyPoint[] = dates.flatMap((d) =>
      diurnal(d, baseLo(d) + MODEL_OFF[m.id], baseHi(d, lead(d)) + MODEL_OFF[m.id]).map((h) => ({ ...h, temp: conv(h.temp!) })),
    );
    const daily: DailyPoint[] = dates.map((d) => ({
      date: d,
      hi: conv(baseHi(d, lead(d)) + MODEL_OFF[m.id]),
      lo: conv(baseLo(d) + MODEL_OFF[m.id]),
      pop: 20,
      precip: convP(basePrecip(d, m.id)),
      wind: 10,
      code: 2,
    }));
    return { id: m.id, name: m.name, daily, hourly, utcOffset: opts.off ?? EST };
  });
  const nws: SourceForecast = {
    id: 'nws',
    name: 'NWS (official)',
    daily: dates.map((d) => ({ date: d, hi: conv(baseHi(d, 1) + 1), lo: conv(baseLo(d)), pop: 30, precip: null, wind: null, code: 3 })),
    hourly: [],
  };
  return [...models, nws];
}

// Epoch ms for a place-local wall-clock time.
export const localMs = (date: string, hh: number, off = EST) => Date.parse(`${date}T${String(hh).padStart(2, '0')}:00:00Z`) - off * 1000;
