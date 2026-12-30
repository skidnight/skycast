// Deterministic fixture builders for the unit tests (no network). Not a test file itself.
import type { DailyPoint, HourlyPoint, SourceForecast } from '../sources';

export const DATES = Array.from({ length: 10 }, (_, i) => `2026-12-${String(20 + i).padStart(2, '0')}`);

// Seeded PRNG (mulberry32) so "random" property tests are reproducible.
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 24 hourly temps for one day: a smooth diurnal curve that bottoms out at 05:00 and peaks at peakHour.
export function diurnal(date: string, lo: number, hi: number, peakHour = 15): HourlyPoint[] {
  return Array.from({ length: 24 }, (_, h) => {
    const phase = h <= peakHour ? (h - 5) / (peakHour - 5) : (24 + 5 - h) / (24 + 5 - peakHour);
    const x = Math.max(0, Math.min(1, phase));
    return { time: `${date}T${String(h).padStart(2, '0')}:00`, temp: lo + ((hi - lo) * (1 - Math.cos(Math.PI * x))) / 2, pop: 10, code: 2 };
  });
}

type DayIn = { hi: number | null; lo: number | null; pop?: number | null; code?: number | null; precip?: number | null };

// A source with one daily row per entry (dates from DATES), optional hourly built from the same hi/lo.
export function source(id: string, name: string, days: DayIn[], opts: { hourly?: boolean; peakHour?: number } = {}): SourceForecast {
  const daily: DailyPoint[] = days.map((d, i) => ({
    date: DATES[i],
    hi: d.hi,
    lo: d.lo,
    pop: d.pop ?? null,
    precip: d.precip ?? 0,
    wind: 10,
    code: d.code ?? 2,
  }));
  const hourly = opts.hourly ? days.flatMap((d, i) => (d.hi == null || d.lo == null ? [] : diurnal(DATES[i], d.lo, d.hi, opts.peakHour))) : [];
  return { id, name, daily, hourly };
}

// The four Open-Meteo models + MET Norway (hourly-built) and NWS (true max/min, no hourly).
export const IDS = { ecmwf: 'ecmwf_ifs025', gfs: 'gfs_seamless', icon: 'icon_seamless', gem: 'gem_seamless', metno: 'metno', nws: 'nws' };
