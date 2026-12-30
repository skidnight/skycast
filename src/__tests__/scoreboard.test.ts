import { calibrationFor, computeScoreboard, type Calibration } from '../scoreboard';
import { MODELS } from '../sources';
import { diurnal } from '../__fixtures__/forecast';

// N consecutive days ending the day before TODAY.
const TODAY = '2026-12-29';
const datesBefore = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 29) - (n - i) * 864e5);
    return d.toISOString().slice(0, 10);
  });

type Spec = {
  n: number;
  rawHi?: (i: number) => number; // what every model's hourly forecast peaks at on day i
  rawLo?: (i: number) => number;
  missHi?: (i: number) => number | null; // observed - forecast (null = no obs high that day)
  missLo?: (i: number) => number;
  miss3Hi?: (i: number) => number; // 3-day-lead forecasts run this much further off
  hoursOn?: (i: number) => number; // hours of data on day i (default 24)
};

// Builds an Open-Meteo Previous Runs-shaped response plus station truth for computeScoreboard.
function fixture(spec: Spec) {
  const { n } = spec;
  const rawHi = spec.rawHi ?? ((i) => 40 + (i % 3));
  const rawLo = spec.rawLo ?? ((i) => 25 + (i % 2));
  const missHi = spec.missHi ?? (() => 2);
  const missLo = spec.missLo ?? (() => -1);
  const miss3 = spec.miss3Hi ?? (() => 0);
  const dates = [...datesBefore(n), TODAY];
  const hourly: Record<string, (number | string | null)[]> = { time: [] };
  const push = (k: string, v: number | string | null) => (hourly[k] ??= []).push(v);
  const byDate = new Map<string, { hi: number | null; lo: number | null; precip: number | null }>();
  dates.forEach((date, i) => {
    const f1 = diurnal(date, rawLo(i), rawHi(i));
    const f3 = diurnal(date, rawLo(i), rawHi(i) - miss3(i));
    const mh = missHi(i);
    const an = diurnal(date, rawLo(i) + missLo(i), rawHi(i) + (mh ?? 0));
    const hours = spec.hoursOn?.(i) ?? 24;
    for (let h = 0; h < hours; h++) {
      push('time', f1[h].time);
      for (const m of MODELS) {
        push(`temperature_2m_previous_day1_${m.id}`, f1[h].temp);
        push(`temperature_2m_previous_day3_${m.id}`, f3[h].temp);
        push(`precipitation_previous_day1_${m.id}`, 0);
        push(`precipitation_previous_day3_${m.id}`, 0);
        push(`temperature_2m_${m.id}`, an[h].temp);
        push(`precipitation_${m.id}`, 0);
      }
    }
    if (date < TODAY) byDate.set(date, { hi: mh == null ? null : rawHi(i) + mh, lo: rawLo(i) + missLo(i), precip: 0 });
  });
  return { prev: { hourly }, truth: { label: 'Test Field (KTST) official daily obs', estimated: false, byDate } };
}

const run = (spec: Spec, unit: 'F' | 'C' = 'F') => {
  const { prev, truth } = fixture(spec);
  return computeScoreboard(prev, truth, { temp: unit }, undefined, 'Testville', TODAY)!;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('computeScoreboard: walk-forward peak correction', () => {
  it('leaves the first CAL_MIN (7) days uncorrected, then adds the mean of the prior misses', () => {
    const miss = [1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3];
    const sb = run({ n: 12, missHi: (i) => miss[i] });
    expect(sb.rows).toHaveLength(12);
    sb.rows.forEach((r, i) => {
      const raw = r.fcRaw[1]!.hi!;
      const expected = i < 7 ? raw : raw + mean(miss.slice(0, i));
      expect(r.fc[1]!.hi).toBeCloseTo(expected, 10);
    });
    expect(sb.cal!.lead1.hi).toBeCloseTo(mean(miss), 10);
    expect(sb.cal!.lead1.lo).toBeCloseTo(-1, 10);
    expect(sb.cal!.days).toBe(12);
  });

  it('uses only days before the one being corrected (changing later obs never changes earlier rows)', () => {
    const a = run({ n: 30, missHi: (i) => (i % 4) - 1 });
    const b = run({ n: 30, missHi: (i) => (i >= 15 ? 6 : (i % 4) - 1) });
    for (let i = 0; i <= 15; i++) expect(b.rows[i].fc[1]).toEqual(a.rows[i].fc[1]);
    for (let i = 16; i < 30; i++) expect(b.rows[i].fc[1]!.hi).not.toBeCloseTo(a.rows[i].fc[1]!.hi!, 5);
    expect(b.cal!.lead1.hi).toBeGreaterThan(a.cal!.lead1.hi);
  });

  it('learns from at most the last CAL_DAYS (21) scored days', () => {
    const sb = run({ n: 30, missHi: (i) => (i <= 8 ? 8 : 0) });
    expect(sb.cal!.days).toBe(21);
    expect(sb.cal!.lead1.hi).toBe(0); // the early 8-degree misses have aged out
    expect(sb.rows[29].fc[1]!.hi! - sb.rows[29].fcRaw[1]!.hi!).toBeCloseTo(8 / 21, 10); // days 8..28
  });

  it('clips one-day busts at 8F and caps the total shift at 3F', () => {
    expect(run({ n: 21, missHi: () => 6 }).cal!.lead1.hi).toBe(3);
    expect(run({ n: 21, missHi: () => -6 }).cal!.lead1.hi).toBe(-3);
    expect(run({ n: 21, missHi: (i) => (i === 10 ? 30 : 1) }).cal!.lead1.hi).toBeCloseTo((20 * 1 + 8) / 21, 10);
  });

  it('uses the Celsius cap (1.7C) in Celsius', () => {
    expect(run({ n: 21, missHi: () => 3 }, 'C').cal!.lead1.hi).toBe(1.7);
  });

  it('keeps cal null (and grades raw) until CAL_MIN days have an observed high', () => {
    const sb = run({ n: 10, missHi: (i) => (i % 5 < 2 ? null : 2) }); // 6 observed highs
    expect(sb.rows).toHaveLength(10);
    expect(sb.cal).toBeNull();
    for (const r of sb.rows) expect(r.fc[1]!.hi).toBe(r.fcRaw[1]!.hi);
  });

  it('learns the 3-day lead separately', () => {
    const sb = run({ n: 21, missHi: () => 1, miss3Hi: () => 2 });
    expect(sb.cal!.lead1.hi).toBeCloseTo(1, 10);
    expect(sb.cal!.lead3.hi).toBeCloseTo(3, 10);
  });

  it('grades the corrected forecast and keeps the raw grades alongside', () => {
    const sb = run({ n: 20, missHi: () => 3 }); // raw highs always 3F cool
    expect(sb.w10.lead1.n).toBe(10);
    expect(sb.w10.lead1.withinRaw).toBe(0);
    expect(sb.w10.lead1.biasHiRaw).toBeCloseTo(-3, 10);
    expect(sb.w10.lead1.within).toBe(10); // corrected by +3 (capped exactly at the miss)
    expect(sb.w10.lead1.biasHi).toBeCloseTo(0, 10);
    expect(sb.w10.precip.correctDry).toBe(10);
  });
});

describe('computeScoreboard: data handling', () => {
  it('skips today and days with fewer than 23 hours, and needs 7 complete days', () => {
    const sb = run({ n: 9, hoursOn: (i) => (i === 3 ? 20 : 24) });
    expect(sb.rows).toHaveLength(8);
    expect(sb.rows.every((r) => r.date < TODAY)).toBe(true);
    expect(run({ n: 6 })).toBeNull();
  });

  it('falls back to the blended model analysis, labelled estimated, when there are no station obs', () => {
    const { prev } = fixture({ n: 10, missHi: () => 2 });
    const sb = computeScoreboard(prev, null, { temp: 'F' }, undefined, 'Nowhere', TODAY)!;
    expect(sb.estimated).toBe(true);
    expect(sb.truth).toMatch(/estimated/);
    expect(sb.rows[0].obsHi).toBeCloseTo(sb.rows[0].fcRaw[1]!.hi! + 2, 10);
  });

  it('returns null without hourly data', () => {
    expect(computeScoreboard({ hourly: { time: [] } }, null, { temp: 'F' }, undefined, 'x', TODAY)).toBeNull();
  });
});

describe('calibrationFor', () => {
  const cal: Calibration = { lead1: { hi: 1, lo: -1 }, lead3: { hi: 2, lo: -2 }, days: 21 };
  it('uses lead1 for today/tomorrow and lead3 after, for hourly-built sources only', () => {
    const adj = calibrationFor(cal)!;
    expect(adj('ecmwf_ifs025', 0)).toEqual(cal.lead1);
    expect(adj('metno', 1)).toEqual(cal.lead1);
    expect(adj('gfs_seamless', 2)).toEqual(cal.lead3);
    for (const id of ['nws', 'pirate', 'tomorrow']) expect(adj(id, 0)).toBeNull();
  });
  it('is undefined without a calibration', () => {
    expect(calibrationFor(null)).toBeUndefined();
    expect(calibrationFor(undefined)).toBeUndefined();
  });
});
