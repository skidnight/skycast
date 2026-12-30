import { calibrationFor, type Calibration } from '../scoreboard';
import { agreementSummary, consensusDaily, consensusHourly, median, weightedMedian, type ConsensusDay } from '../consensus';
import { hourlyNote, peakCorrection, reconciles } from '../reconcile';
import { DATES, IDS, rng, source } from '../__fixtures__/forecast';
import type { SourceForecast } from '../sources';

const flat = (hi: number, lo: number, n = 10, extra: { pop?: number; code?: number } = {}) => Array.from({ length: n }, () => ({ hi, lo, ...extra }));
const cal = (hi1: number, lo1: number, hi3 = hi1, lo3 = lo1): Calibration => ({ lead1: { hi: hi1, lo: lo1 }, lead3: { hi: hi3, lo: lo3 }, days: 21 });
const rowsRange = (d: ConsensusDay, k: 'hi' | 'lo') => {
  const xs = d.perSource.map((p) => p[k]).filter((x): x is number => x != null);
  return [Math.min(...xs), Math.max(...xs)];
};

describe('median / weightedMedian', () => {
  it('median handles odd, even and empty', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it('equal weights fall back to the plain median', () => {
    expect(weightedMedian([1, 2, 3, 10].map((v) => ({ v, w: 0.7 })))).toBe(2.5);
  });
  it('a heavier source pulls the median toward it', () => {
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 2, w: 1 }, { v: 10, w: 3 }])).toBe(10);
  });
  it('averages the two middle values when the cumulative weight hits exactly half', () => {
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 3, w: 2 }, { v: 5, w: 3 }])).toBe(4);
  });
  it('ignores zero weights and returns null with nothing left', () => {
    expect(weightedMedian([{ v: 100, w: 0 }, { v: 5, w: 1 }])).toBe(5);
    expect(weightedMedian([{ v: 1, w: 0 }])).toBeNull();
  });
});

describe('consensusDaily', () => {
  const four = (his: number[], los: number[]) => [
    source(IDS.ecmwf, 'ECMWF', flat(his[0], los[0])),
    source(IDS.gfs, 'GFS (NOAA)', flat(his[1], los[1])),
    source(IDS.icon, 'ICON (DWD)', flat(his[2], los[2])),
    source(IDS.gem, 'GEM (Canada)', flat(his[3], los[3])),
  ];

  it('takes the median high/low and keeps raw numbers when there is no correction', () => {
    const [d] = consensusDaily(four([38, 39, 40, 41], [25, 28, 29, 30]), 'F');
    expect(d.date).toBe(DATES[0]);
    expect(d.hi).toBe(39.5);
    expect(d.lo).toBe(28.5);
    expect(d.perSource.every((p) => p.adj === null && p.hi === p.rawHi && p.lo === p.rawLo)).toBe(true);
    expect(d.hiSpread).toEqual({ min: 38, max: 41, n: 4 });
  });

  it('grades confidence by the spread of highs (F thresholds 4 / 8)', () => {
    expect(consensusDaily(four([40, 41, 42, 44], [30, 30, 30, 30]), 'F')[0].confidence).toBe('high');
    expect(consensusDaily(four([40, 41, 42, 47], [30, 30, 30, 30]), 'F')[0].confidence).toBe('medium');
    expect(consensusDaily(four([40, 41, 42, 49], [30, 30, 30, 30]), 'F')[0].confidence).toBe('low');
    expect(consensusDaily([source(IDS.ecmwf, 'ECMWF', flat(40, 30))], 'F')[0].confidence).toBe('n/a');
  });

  it('a wet/dry split knocks high confidence down to medium', () => {
    const srcs = [
      source(IDS.ecmwf, 'ECMWF', flat(40, 30, 10, { pop: 80, code: 63 })),
      source(IDS.gfs, 'GFS (NOAA)', flat(40, 30, 10, { pop: 70, code: 61 })),
      source(IDS.icon, 'ICON (DWD)', flat(41, 30, 10, { pop: 10, code: 2 })),
      source(IDS.gem, 'GEM (Canada)', flat(41, 30, 10, { pop: 20, code: 3 })),
    ];
    const [d] = consensusDaily(srcs, 'F');
    expect(d.agreeWet).toBe(2);
    expect(d.confidence).toBe('medium');
    expect(agreementSummary(d, 'F')).toBe('4 sources, highs within 1°F, 2 of 4 expect precip');
  });

  it('weights the precip chance by source weight', () => {
    const srcs = [source(IDS.ecmwf, 'ECMWF', flat(40, 30, 10, { pop: 100 })), source(IDS.gfs, 'GFS (NOAA)', flat(40, 30, 10, { pop: 0 }))];
    expect(consensusDaily(srcs, 'F', { [IDS.ecmwf]: 3, [IDS.gfs]: 1 })[0].pop).toBe(75);
  });

  it('applies the peak correction to hourly-built sources only, and shows it in perSource', () => {
    const srcs = [...four([38, 39, 40, 41], [25, 28, 29, 30]), source(IDS.nws, 'NWS (official)', flat(42, 26))];
    const days = consensusDaily(srcs, 'F', undefined, calibrationFor(cal(1.5, -1.3, 2, -0.5)));
    const ecmwf = days[0].perSource.find((p) => p.id === IDS.ecmwf)!;
    expect(ecmwf).toMatchObject({ rawHi: 38, rawLo: 25, hi: 39.5, adj: { hi: 1.5, lo: -1.3 } });
    expect(ecmwf.lo).toBeCloseTo(23.7);
    const nws = days[0].perSource.find((p) => p.id === IDS.nws)!;
    expect(nws).toMatchObject({ hi: 42, rawHi: 42, adj: null });
    // today and tomorrow use the 1-day correction, later days the 3-day one
    expect(days[1].perSource[0].adj).toEqual({ hi: 1.5, lo: -1.3 });
    expect(days[2].perSource[0].adj).toEqual({ hi: 2, lo: -0.5 });
    expect(peakCorrection(days[0])).toEqual({ hi: 1.5, lo: -1.3 });
    // the spread is computed from the same numbers the rows show
    expect(days[0].hiSpread).toMatchObject({ min: rowsRange(days[0], 'hi')[0], max: rowsRange(days[0], 'hi')[1] });
  });

  it('treats a zero correction as no correction', () => {
    const [d] = consensusDaily(four([38, 39, 40, 41], [25, 28, 29, 30]), 'F', undefined, () => ({ hi: 0, lo: 0 }));
    expect(d.perSource.every((p) => p.adj === null)).toBe(true);
  });

  // Regression: Indianapolis, Dec 29 2026. The consensus (41F) was built from peak-corrected values while the
  // rows showed raw model output (38-41F). With a big enough correction the consensus left the rows' range.
  it('REGRESSION: displayed consensus stays within the displayed per-source rows under peak correction', () => {
    const srcs = four([38.4, 39.4, 39.6, 40.2], [29.6, 29.1, 30.2, 25.3]);
    const [d] = consensusDaily(srcs, 'F', undefined, calibrationFor(cal(3, -1.5)));
    const raw = d.perSource.map((p) => p.rawHi!);
    expect(Math.round(d.hi!)).toBeGreaterThan(Math.round(Math.max(...raw))); // the old screen: 43 next to rows of 38-40
    const [min, max] = rowsRange(d, 'hi');
    expect(d.hi!).toBeGreaterThanOrEqual(min);
    expect(d.hi!).toBeLessThanOrEqual(max);
    expect(reconciles(d)).toBe(true);
  });

  it('PROPERTY: the invariant holds for random sources, weights and corrections (seeded)', () => {
    const rand = rng(20261229);
    const ids = Object.values(IDS);
    for (let trial = 0; trial < 300; trial++) {
      const unit = rand() < 0.5 ? 'F' : 'C';
      const n = 1 + Math.floor(rand() * ids.length);
      const srcs: SourceForecast[] = ids.slice(0, n).map((id) =>
        source(
          id,
          id,
          Array.from({ length: 10 }, () => {
            const base = -10 + rand() * 100;
            return { hi: rand() < 0.1 ? null : base + rand() * 15, lo: rand() < 0.1 ? null : base - rand() * 15, pop: Math.round(rand() * 100) };
          }),
        ),
      );
      const weights = rand() < 0.5 ? Object.fromEntries(ids.map((id) => [id, 0.3 + rand() * 1.5])) : undefined;
      const c = rand() < 0.8 ? cal(rand() * 6 - 3, rand() * 6 - 3, rand() * 6 - 3, rand() * 6 - 3) : null;
      for (const d of consensusDaily(srcs, unit, weights, calibrationFor(c))) {
        if (!reconciles(d)) throw new Error(`invariant broken (trial ${trial}): ${JSON.stringify(d)}`);
      }
    }
  });
});

describe('consensusHourly + hourlyNote', () => {
  const peaks = [13, 15, 17, 14];
  const srcs = [IDS.ecmwf, IDS.gfs, IDS.icon, IDS.gem].map((id, i) => source(id, id, flat(40 + i, 28 + i), { hourly: true, peakHour: peaks[i] }));

  it('medians each hour and reports the model range', () => {
    const hours = consensusHourly(srcs, DATES[0]);
    expect(hours).toHaveLength(24);
    const h5 = hours.find((h) => h.time.endsWith('T05:00'))!;
    expect(h5.temp).toBe(29.5); // all models at their lows (28..31)
    expect(h5.tMin).toBe(28);
    expect(h5.tMax).toBe(31);
  });

  it('explains why the strip peaks below the daily high (models peak at different hours) and mentions the correction', () => {
    const d = consensusDaily(srcs, 'F', undefined, calibrationFor(cal(1.5, -1.3)))[0];
    const hours = consensusHourly(srcs, DATES[0]);
    const note = hourlyNote(d, hours)!;
    const hMax = Math.round(Math.max(...hours.map((h) => h.temp!)));
    expect(hMax).toBeLessThan(Math.round(d.hi!));
    expect(note).toContain(`peaks at ${hMax}° vs the ${Math.round(d.hi!)}° high`);
    expect(note).toContain('+1.5° on highs');
    expect(note).toContain('−1.3° on lows');
  });

  it('returns null when the strip already matches the daily high/low', () => {
    const same = [source(IDS.ecmwf, 'ECMWF', flat(40, 28), { hourly: true })];
    const d = consensusDaily(same, 'F')[0];
    expect(hourlyNote(d, consensusHourly(same, DATES[0]))).toBeNull();
  });

  it('falls back to a neutral explanation when the strip runs warmer than the daily high', () => {
    const hourlyOnly = source(IDS.ecmwf, 'ECMWF', flat(45, 28), { hourly: true });
    const nws = source(IDS.nws, 'NWS (official)', flat(40, 28));
    const d = consensusDaily([nws], 'F')[0];
    const note = hourlyNote(d, consensusHourly([hourlyOnly, nws], DATES[0]))!;
    expect(note).toContain('sources without hourly data');
  });
});
