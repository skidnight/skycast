// Trust guard under observation failures. Whatever happens to the station obs behind the peak correction
// (IEM timing out, NWS fallback, saved obs, no obs at all, no forecast history), the consensus and the
// per-source rows on screen must stay on the same basis: every hourly-built row carries exactly the
// calibration the consensus used, and the consensus is the weighted median of the rows as displayed.
// (Regression context: Indianapolis, Dec 29 2026, consensus 41F next to raw rows of 38-40F.)
import AsyncStorage from '@react-native-async-storage/async-storage';
import { consensusDaily, weightedMedian, type ConsensusDay, type Weights } from '../consensus';
import { OBS_TUNING } from '../observations';
import { reconciles } from '../reconcile';
import { calibrationFor, fetchScoreboard, type Calibration } from '../scoreboard';
import { MODELS, type Place, type SourceForecast } from '../sources';
import { buildTimeline } from '../widgetData';
import { diurnal, IDS, source } from '../__fixtures__/forecast';
import { daysBefore, iemMonth, metarDay, routeFetch } from '../__fixtures__/observations';

jest.mock('../widgets/Forecast', () => ({ __esModule: true, default: { updateTimeline: jest.fn(), updateSnapshot: jest.fn(), reload: jest.fn() } }));

const TODAY = '2026-12-29';
const NOW = Date.parse('2026-12-29T17:00:00Z');
const PAST = daysBefore(TODAY, 30);
// station truth; the models' hourly-built highs ran 2F cool and lows 1F warm (the missed peak)
const TRUTH = Object.fromEntries(PAST.map((d, i) => [d, { hi: 42 + (i % 4), lo: 27 + (i % 3), precip: 0 }]));
const MISS_HI = 2, MISS_LO = -1, ANALYSIS_BIAS = 0.5; // model analysis (the "estimated" truth) runs 0.5F above forecasts

// Open-Meteo Previous Runs response: 30 past days + today, local times, EST.
function previousRuns() {
  const hourly: Record<string, (string | number)[]> = { time: [] };
  const push = (k: string, v: string | number) => (hourly[k] ??= []).push(v);
  for (const d of [...PAST, TODAY]) {
    const t = TRUTH[d] ?? { hi: 44, lo: 28 };
    const fc = diurnal(d, t.lo - MISS_LO, t.hi - MISS_HI);
    for (let h = 0; h < 24; h++) {
      push('time', fc[h].time);
      for (const m of MODELS) {
        for (const lead of [1, 3]) {
          push(`temperature_2m_previous_day${lead}_${m.id}`, fc[h].temp!);
          push(`precipitation_previous_day${lead}_${m.id}`, 0);
        }
        push(`temperature_2m_${m.id}`, fc[h].temp! + ANALYSIS_BIAS);
        push(`precipitation_${m.id}`, 0);
      }
    }
  }
  return { utc_offset_seconds: -5 * 3600, hourly };
}

const ok = (body: any) => ({ body });
const ROUTES = {
  prev: [/previous-runs-api\.open-meteo\.com/, ok(previousRuns())] as [RegExp, any],
  points: [/api\.weather\.gov\/points\//, ok({ properties: { observationStations: 'https://api.weather.gov/gridpoints/IND/1,1/stations' } })] as [RegExp, any],
  stations: [/\/stations$/, ok({ features: [{ properties: { stationIdentifier: 'KIND', name: 'Indianapolis Intl' } }] })] as [RegExp, any],
  meta: [/mesonet\.agron\.iastate\.edu\/api\/1\/station\//, ok({ data: [{ network: 'IN_ASOS' }] })] as [RegExp, any],
  daily: [/mesonet\.agron\.iastate\.edu\/api\/1\/daily\.json/, (url: string) => {
    const m = url.match(/year=(\d+)&month=(\d+)/)!;
    return ok(iemMonth(TRUTH, +m[1], +m[2]));
  }] as [RegExp, any],
  obs: [/api\.weather\.gov\/stations\/KIND\/observations/, ok({ features: PAST.slice(-7).flatMap((d) => metarDay(d, -5, TRUTH[d].hi, TRUTH[d].lo)) })] as [RegExp, any],
};
const down = (r: [RegExp, any], how: 'hang' | 'neterr' | number = 'hang'): [RegExp, any] => [r[0], how];

// Today's forecast: the Indy regression numbers, 10 days.
const flat = (hi: number, lo: number) => Array.from({ length: 10 }, (_, i) => ({ hi: hi + (i % 3), lo: lo + (i % 2), pop: 20 }));
const SOURCES: SourceForecast[] = [
  source(IDS.ecmwf, 'ECMWF', flat(38.4, 29.6), { hourly: true }),
  source(IDS.gfs, 'GFS (NOAA)', flat(39.4, 29.1), { hourly: true }),
  source(IDS.icon, 'ICON (DWD)', flat(39.6, 30.2), { hourly: true }),
  source(IDS.gem, 'GEM (Canada)', flat(40.2, 25.3), { hourly: true }),
  source(IDS.metno, 'MET Norway', flat(39.0, 28.0), { hourly: true }),
  source(IDS.nws, 'NWS (official)', flat(41, 26)),
];
const WEIGHTS = { ecmwf_ifs025: 1.14, icon_seamless: 1.03, gfs_seamless: 0.95, gem_seamless: 0.88 };

// The basis check the screen depends on.
function expectSameBasis(days: ConsensusDay[], cal: Calibration | null, weights: Weights) {
  const adjust = calibrationFor(cal);
  expect(days.length).toBe(10);
  days.forEach((d, di) => {
    for (const p of d.perSource) {
      const want = adjust?.(p.id, di) ?? null;
      expect(p.adj).toEqual(want && (want.hi || want.lo) ? want : null); // the row carries the consensus's calibration
      expect(p.hi).toBeCloseTo(p.rawHi! + (p.adj?.hi ?? 0), 10);
      expect(p.lo).toBeCloseTo(p.rawLo! + (p.adj?.lo ?? 0), 10);
    }
    // the consensus is computed from exactly the numbers the rows show
    const wm = (k: 'hi' | 'lo') => weightedMedian(d.perSource.filter((p) => p[k] != null).map((p) => ({ v: p[k]!, w: weights?.[p.id] ?? 1 })));
    expect(d.hi).toBe(wm('hi'));
    expect(d.lo).toBe(wm('lo'));
    expect(reconciles(d)).toBe(true);
  });
}

let k = 0;
const newPlace = (): Place => ({ name: `Indianapolis ${++k}`, lat: 39.7 + k * 0.01, lon: -86.16 });

async function scenario(routes: [RegExp, any][], weights: Weights, p = newPlace()) {
  routeFetch(routes);
  const sb = await fetchScoreboard(p, { temp: 'F' }, weights ?? undefined);
  const cal = sb?.cal ?? null; // what App.tsx feeds consensusDaily / the widget / background alerts
  const days = consensusDaily(SOURCES, 'F', weights, calibrationFor(cal));
  expectSameBasis(days, cal, weights);
  // the widget (and the background alert check, which uses the same call) show the same numbers
  const tl = buildTimeline({ place: p, unit: 'F', weights: (weights ?? null) as any, cal, updated: NOW }, SOURCES, NOW);
  const shown = tl.flatMap((e) => e.props.days);
  expect(shown.length).toBeGreaterThan(0);
  for (const w of shown) {
    const a = days.find((d) => d.date === w.date)!;
    expect([w.hi, w.lo]).toEqual([a.hi, a.lo]);
  }
  return { sb, cal, days, p };
}
const clearScoreboardCache = async () => {
  const keys = (await AsyncStorage.getAllKeys()).filter((x) => x.startsWith('skycast.scoreboard.'));
  await AsyncStorage.multiRemove(keys);
};

const TUNING = { ...OBS_TUNING };
beforeEach(async () => {
  await AsyncStorage.clear();
  Object.assign(OBS_TUNING, TUNING, { timeoutMs: 40, backoffMs: 1, phaseBudgetMs: 2000 });
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

describe.each([
  ['unweighted', undefined],
  ['accuracy-weighted', WEIGHTS],
])('peak correction under observation failures keeps consensus and rows on one basis (%s)', (_n, weights) => {
  it('IEM up: station-based correction; Indy-style consensus sits inside the corrected rows', async () => {
    const { sb, cal, days } = await scenario(Object.values(ROUTES), weights);
    expect(sb!.estimated).toBe(false);
    expect(cal!.lead1.hi).toBeCloseTo(MISS_HI, 5);
    expect(cal!.lead1.lo).toBeCloseTo(MISS_LO, 5);
    const ecmwf = days[0].perSource.find((p) => p.id === IDS.ecmwf)!;
    expect(ecmwf.rawHi).toBe(38.4);
    expect(ecmwf.hi).toBeCloseTo(40.4, 5);
    expect(Math.round(days[0].hi!)).toBe(41); // consensus 41 next to rows of 40-42 (raw rows 38-41 one tap away)
  });

  it('IEM timing out: NWS fallback gives a station-based correction, same basis', async () => {
    const { sb, cal } = await scenario([ROUTES.prev, ROUTES.points, ROUTES.stations, down(ROUTES.meta), down(ROUTES.daily), ROUTES.obs], weights);
    expect(sb!.estimated).toBe(false);
    expect(sb!.truth).toContain('NWS observations');
    expect(cal!.days).toBe(7);
    expect(cal!.lead1.hi).toBeCloseTo(MISS_HI, 0);
  });

  it('IEM and NWS both down: the obs saved on device keep the same correction, same basis', async () => {
    const first = await scenario(Object.values(ROUTES), weights);
    await clearScoreboardCache(); // force a recompute, as after the 6h scoreboard cache expires
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 864e5);
    const again = await scenario([ROUTES.prev, ROUTES.points, down(ROUTES.stations), down(ROUTES.meta), down(ROUTES.daily, 503), down(ROUTES.obs, 'neterr')], weights, first.p);
    expect(again.sb!.truth).toContain('saved on this device');
    expect(again.cal).toEqual(first.cal);
    expect(again.days.map((d) => d.hi)).toEqual(first.days.map((d) => d.hi));
  });

  it('no station obs at all: falls back to the labelled estimate, still one basis', async () => {
    const { sb, cal } = await scenario([ROUTES.prev, down(ROUTES.points), down(ROUTES.meta), down(ROUTES.obs)], weights);
    expect(sb!.estimated).toBe(true);
    expect(cal!.lead1.hi).toBeCloseTo(ANALYSIS_BIAS, 5);
  });

  it('no forecast history either (Previous Runs down): no correction anywhere, rows and consensus both raw', async () => {
    const { sb, cal, days } = await scenario([down(ROUTES.prev, 'neterr')], weights);
    expect(sb).toBeNull();
    expect(cal).toBeNull();
    expect(days.every((d) => d.perSource.every((p) => p.adj === null && p.hi === p.rawHi))).toBe(true);
  });

  it('every obs source hanging: the scoreboard still resolves quickly, to the labelled estimate, on one basis', async () => {
    const t0 = performance.now();
    const { sb } = await scenario([ROUTES.prev, ROUTES.points, ROUTES.stations, down(ROUTES.meta), down(ROUTES.daily), down(ROUTES.obs)], weights);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(sb!.estimated).toBe(true); // degraded to the estimate, labelled, instead of hanging
  });
});

// Sanity: these are real differences, so the basis checks above aren't vacuous.
it('the scenarios really produce different corrections', async () => {
  const a = await scenario(Object.values(ROUTES), undefined);
  const b = await scenario([ROUTES.prev, down(ROUTES.points), down(ROUTES.meta), down(ROUTES.obs)], undefined);
  expect(a.cal!.lead1.hi).not.toBeCloseTo(b.cal!.lead1.hi, 1);
  expect(a.days[0].hi).not.toBe(b.days[0].hi);
});
