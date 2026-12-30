import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchStationDaily, mergeDays, nwsDailyFromObs, OBS_TUNING, obsCacheKey, type ObsCache } from '../observations';
import type { Place } from '../sources';
import { daysBefore, iemMonth, metarDay, routeFetch } from '../__fixtures__/observations';

const TODAY = '2026-12-29';
const NOW = Date.parse('2026-12-29T17:00:00Z'); // noon EST
const OFF = -5 * 3600; // EST, seconds
const DATES = daysBefore(TODAY, 30); // Nov 29 .. Dec 28
const F = { temp: 'F' } as const;
// "truth": official daily max/min at the station for each graded date
const TRUTH: Record<string, { hi: number; lo: number; precip: number }> = Object.fromEntries(
  DATES.map((d, i) => [d, { hi: 42 + (i % 4), lo: 27 + (i % 3), precip: i % 5 === 0 ? 0.2 : 0 }]),
);

// Each test gets its own place: sources.ts caches the NWS /points lookup per location.
let k = 0;
const newPlace = (): Place => ({ name: `Testville ${++k}`, lat: 39.5 + k * 0.01, lon: -86.1 });

const STATIONS = {
  body: {
    features: [
      { properties: { stationIdentifier: 'KTST', name: 'Test Field' } },
      { properties: { stationIdentifier: 'KTWO', name: 'Second Field' } },
      { properties: { stationIdentifier: 'KTRI', name: 'Third Field' } },
    ],
  },
};
const POINTS = { body: { properties: { observationStations: 'https://api.weather.gov/gridpoints/TST/1,1/stations' } } };
const IEM_META = { body: { data: [{ network: 'IN_ASOS' }] } };
// IEM daily summaries, optionally only for some dates (e.g. as of a few days ago)
const iemDailyFor = (keep: (d: string) => boolean) => (url: string) => {
  const m = url.match(/year=(\d+)&month=(\d+)/)!;
  return { body: iemMonth(Object.fromEntries(Object.entries(TRUTH).filter(([d]) => keep(d))), +m[1], +m[2]) };
};
const iemDaily = iemDailyFor(() => true);
// NWS keeps about a week: METARs for the last 7 graded days (with 24h groups unless told otherwise)
const nwsObs = (opts: Parameters<typeof metarDay>[4] = {}, days = DATES.slice(-7)) => ({
  body: { features: days.flatMap((d) => metarDay(d, -5, TRUTH[d].hi, TRUTH[d].lo, opts)).reverse() },
});

type Route = Parameters<typeof routeFetch>[0][number];
const R = {
  points: (r: any = POINTS): Route => [/api\.weather\.gov\/points\//, r],
  stations: (r: any = STATIONS): Route => [/\/stations$/, r],
  meta: (r: any = IEM_META): Route => [/mesonet\.agron\.iastate\.edu\/api\/1\/station\//, r],
  daily: (r: any = iemDaily): Route => [/mesonet\.agron\.iastate\.edu\/api\/1\/daily\.json/, r],
  obs: (r: any = nwsObs()): Route => [/api\.weather\.gov\/stations\/K[A-Z]+\/observations/, r],
};
const iemCalls = (calls: string[]) => calls.filter((u) => u.includes('mesonet.agron.iastate.edu'));
const saved = async (p: Place) => JSON.parse((await AsyncStorage.getItem(obsCacheKey(p)))!) as ObsCache;

const TUNING = { ...OBS_TUNING };
beforeEach(async () => {
  await AsyncStorage.clear();
  Object.assign(OBS_TUNING, TUNING, { timeoutMs: 40, backoffMs: 1, phaseBudgetMs: 2000 });
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

describe('nwsDailyFromObs (api.weather.gov observations -> daily max/min/precip)', () => {
  it("takes the midnight METAR's 24-hour max/min group as that day's official extremes", () => {
    const days = nwsDailyFromObs(metarDay('2026-12-28', -5, 39, 28, { skipHours: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), OFF);
    // too few hourly readings to trust a computed max/min, but the 24h group is the real thing
    expect(days['2026-12-28']).toMatchObject({ src: 'nws24' });
    expect(days['2026-12-28'].hi).toBeCloseTo(39, 0);
    expect(days['2026-12-28'].lo).toBeCloseTo(28, 0);
  });

  it('assigns the 24h group to the right day in standard and daylight time', () => {
    // KIND's midnight-LST METAR is 04:54Z: 23:54 EST in winter, 00:54 EDT in summer
    const g = (ts: string) => ({ properties: { timestamp: ts, rawMessage: 'KIND 290454Z RMK AO2 400391022', temperature: { value: null } } });
    expect(Object.keys(nwsDailyFromObs([g('2026-12-29T04:54:00+00:00')], -5 * 3600))).toEqual(['2026-12-28']);
    expect(Object.keys(nwsDailyFromObs([g('2026-07-15T04:54:00+00:00')], -4 * 3600))).toEqual(['2026-07-14']);
    const d = nwsDailyFromObs([g('2026-12-29T04:54:00+00:00')], -5 * 3600)['2026-12-28'];
    expect(d.hi).toBeCloseTo(39.0, 1); // 3.9C
    expect(d.lo).toBeCloseTo(28.0, 1); // -2.2C
  });

  it("without a 24h group, uses the day's METAR readings plus 6-hour max/min groups inside the day", () => {
    // 6h max at 18Z (13:00 EST, window 12-18Z inside the day) beats every hourly reading;
    // the 06Z group's window (00-06Z = 19:00-01:00 EST) straddles midnight and must be ignored.
    const extra = (h: number) => (h === 13 ? '10200' : h === 1 ? '10300 21100' : ''); // 13:00 EST = 18Z, 01:00 EST = 06Z
    const days = nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { with24h: false, extra, minute: 0 }), OFF);
    expect(days['2026-12-20'].src).toBe('nws');
    expect(days['2026-12-20'].hi).toBeCloseTo(68, 1); // 20.0C from the 6h group
    expect(days['2026-12-20'].lo).toBeCloseTo(30, 0); // the straddling -10C min was ignored
  });

  it('skips non-METAR (5-minute, whole-degree) readings and days with fewer than 20 hours of METARs', () => {
    const feats = [
      ...metarDay('2026-12-20', -5, 40, 30, { with24h: false }),
      { properties: { timestamp: '2026-12-20T20:05:00+00:00', rawMessage: '', temperature: { value: 30 } } }, // 86F, no raw
      ...metarDay('2026-12-21', -5, 50, 35, { with24h: false, skipHours: [1, 2, 3, 4, 5] }),
    ];
    const days = nwsDailyFromObs(feats, OFF);
    expect(days['2026-12-20'].hi).toBeCloseTo(40, 0);
    expect(days['2026-12-21']).toBeUndefined();
  });

  it('sums hourly precip from routine METARs only, and gives null when it cannot be trusted', () => {
    const wet = metarDay('2026-12-20', -5, 40, 30, { precipHours: { 9: 0.05, 10: 0.12 } });
    // a SPECI between routine reports repeats the running total and must not be double counted
    const speci = { properties: { timestamp: '2026-12-20T15:20:00+00:00', rawMessage: 'KTST 201520Z RMK AO2 P0010 T00500000', temperature: { value: 5 } } };
    expect(nwsDailyFromObs([...wet, speci], OFF)['2026-12-20'].precip).toBeCloseTo(0.17, 5);
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30), OFF)['2026-12-20'].precip).toBe(0);
    // 21 of 24 routine reports: can't call it dry, but measured rain still proves it was wet
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { skipHours: [1, 2, 3] }), OFF)['2026-12-20'].precip).toBeNull();
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { skipHours: [1, 2, 3], precipHours: { 9: 0.03 } }), OFF)['2026-12-20'].precip).toBeCloseTo(0.03, 5);
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { skipHours: [1, 2, 3, 4, 6], precipHours: { 9: 0.03 } }), OFF)['2026-12-20'].precip).toBeNull(); // 19
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { ao2: false }), OFF)['2026-12-20'].precip).toBeNull();
    expect(nwsDailyFromObs(metarDay('2026-12-20', -5, 40, 30, { extra: (h) => (h === 4 ? 'P////' : '') }), OFF)['2026-12-20'].precip).toBeNull();
  });
});

describe('mergeDays', () => {
  it('prefers IEM over the NWS 24h group over NWS readings, and newer data on a tie', () => {
    const a = { d1: { hi: 1, lo: 0, precip: 0, src: 'iem' as const }, d2: { hi: 2, lo: 0, precip: 0, src: 'nws' as const } };
    const b = { d1: { hi: 9, lo: 0, precip: 0, src: 'nws24' as const }, d2: { hi: 8, lo: 0, precip: 0, src: 'nws' as const }, d3: { hi: 3, lo: 0, precip: 0, src: 'nws' as const } };
    expect(Object.fromEntries(Object.entries(mergeDays(a, b)).map(([d, x]) => [d, x.hi]))).toEqual({ d1: 1, d2: 8, d3: 3 });
  });
});

describe('fetchStationDaily: timeout, retry, fallback, cache', () => {
  it('uses IEM daily summaries when IEM answers, in the requested unit, and saves them on device', async () => {
    const p = newPlace();
    const { calls } = routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t).toMatchObject({ label: 'Test Field (KTST) official daily obs', estimated: false, via: 'live' });
    expect(t.byDate.size).toBe(30);
    expect(t.byDate.get(DATES[3])).toEqual({ hi: TRUTH[DATES[3]].hi, lo: TRUTH[DATES[3]].lo, precip: TRUTH[DATES[3]].precip });
    expect(calls.some((u) => u.includes('/observations'))).toBe(false); // no fallback needed
    const c = await saved(p);
    expect(c).toMatchObject({ v: 1, station: { id: 'KTST', network: 'IN_ASOS' }, fetchedAt: NOW });
    expect(Object.keys(c.days)).toHaveLength(30);

    const tc = (await fetchStationDaily(p, { temp: 'C' }, DATES, OFF))!; // cached, converted
    expect(tc.byDate.get(DATES[3])!.hi).toBeCloseTo(((TRUTH[DATES[3]].hi - 32) * 5) / 9, 10);
  });

  it('serves a fresh cache (under 6h, has yesterday) with no network at all', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    await fetchStationDaily(p, F, DATES, OFF);
    const { fn } = routeFetch([]); // everything 404s now
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 5 * 3600e3);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(fn).not.toHaveBeenCalled();
    expect(t).toMatchObject({ via: 'cache', label: 'Test Field (KTST) official daily obs' });
  });

  it('refetches once the cache is older than the freshness window', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    await fetchStationDaily(p, F, DATES, OFF);
    const { calls } = routeFetch([R.points(), R.stations(), R.daily()]);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 7 * 3600e3);
    expect((await fetchStationDaily(p, F, DATES, OFF))!.via).toBe('live');
    expect(iemCalls(calls).some((u) => u.includes('/station/'))).toBe(false); // network remembered from last time
  });

  it('when IEM times out: retries once, stops asking IEM about other stations, and falls back to NWS observations', async () => {
    const p = newPlace();
    const { calls } = routeFetch([R.points(), R.stations(), R.meta('hang'), R.daily('hang'), R.obs()]);
    const w0 = performance.now();
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(performance.now() - w0).toBeLessThan(1500); // bounded by the timeouts, not the platform default
    expect(iemCalls(calls)).toEqual([expect.stringContaining('/station/TST.json'), expect.stringContaining('/station/TST.json')]); // 1 try + 1 retry, KTWO/KTRI never asked
    expect(t).toMatchObject({ estimated: false, via: 'live' });
    expect(t.label).toBe('Test Field (KTST) official daily obs (recent days from NWS observations)');
    expect(t.byDate.size).toBe(7);
    for (const d of DATES.slice(-7)) expect(t.byDate.get(d)!.hi).toBeCloseTo(TRUTH[d].hi, 0);
    expect((await saved(p)).days[DATES[29]].src).toBe('nws24');
  });

  it('falls back the same way on IEM 5xx and network errors', async () => {
    for (const bad of [503, 'neterr'] as const) {
      const p = newPlace();
      const { calls } = routeFetch([R.points(), R.stations(), R.meta(bad), R.obs()]);
      const t = (await fetchStationDaily(p, F, DATES, OFF))!;
      expect(t.byDate.size).toBe(7);
      expect(iemCalls(calls)).toHaveLength(2);
    }
  });

  it('tops up a saved IEM history with NWS obs when IEM is down, keeping IEM values where both exist', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily(iemDailyFor((d) => d <= DATES[26]))]);
    await fetchStationDaily(p, F, DATES.slice(0, 27), OFF); // last good IEM fetch, 3 days ago
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 3 * 864e5);
    // the NWS week overlaps the saved IEM days; its numbers differ a bit and must not override IEM
    const shifted = { body: { features: DATES.slice(-7).flatMap((d) => metarDay(d, -5, TRUTH[d].hi + 1, TRUTH[d].lo)) } };
    routeFetch([R.points(), R.stations(), R.daily(503), R.obs(shifted)]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t.byDate.size).toBe(30);
    expect(t.byDate.get(DATES[24])!.hi).toBe(TRUTH[DATES[24]].hi); // saved IEM value kept
    expect(t.byDate.get(DATES[29])!.hi).toBeCloseTo(TRUTH[DATES[29]].hi + 1, 0); // new day from NWS
    expect(t.via).toBe('live');
  });

  it('keeps the IEM month that answered when the other month times out', async () => {
    const p = newPlace();
    const decOnly = (url: string) => (url.includes('month=11') ? 'hang' : iemDaily(url));
    const { calls } = routeFetch([R.points(), R.stations(), R.meta(), R.daily(decOnly), R.obs()]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t.byDate.size).toBe(28); // Dec 1-28; Nov 29-30 went with the timed-out month
    expect(t.label).toBe('Test Field (KTST) official daily obs');
    expect(calls.some((u) => u.includes('/observations'))).toBe(false);
  });

  it('merges a thin IEM history with the NWS week rather than discarding either', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily(iemDailyFor((d) => d >= DATES[18] && d <= DATES[20])), R.obs()]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t.byDate.size).toBe(10); // 3 IEM days + 7 NWS days
    const c = await saved(p);
    expect([c.days[DATES[19]].src, c.days[DATES[29]].src]).toEqual(['iem', 'nws24']);
    expect(t.label).toContain('recent days from NWS observations');
  });

  it('when IEM and NWS both fail, serves the saved obs (labelled) within the max age', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    await fetchStationDaily(p, F, DATES, OFF);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 2 * 864e5);
    routeFetch([R.points('hang'), R.stations('hang'), R.meta('hang'), R.daily('hang'), R.obs('hang')]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t).toMatchObject({ via: 'stale-cache', estimated: false });
    expect(t.label).toContain('saved on this device, live obs unavailable');
    expect(t.byDate.size).toBe(30);
  });

  it('drops saved obs older than the max age, returning null so the scoreboard can say "estimated"', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    await fetchStationDaily(p, F, DATES, OFF);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + OBS_TUNING.maxAgeMs + 1);
    routeFetch([R.points(503), R.meta(503), R.obs(503)]);
    expect(await fetchStationDaily(p, F, DATES, OFF)).toBeNull();
  });

  it('with NWS /points down, still reaches IEM through the station saved last time', async () => {
    const p = newPlace();
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    await fetchStationDaily(p, F, DATES, OFF);
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 864e5);
    const { calls } = routeFetch([R.points(503), R.daily()]);
    const t = (await fetchStationDaily(p, F, DATES, OFF))!;
    expect(t.via).toBe('live');
    expect(iemCalls(calls).every((u) => u.includes('station=TST&network=IN_ASOS'))).toBe(true);
  });

  it('outside the US (NWS 404, nothing saved) returns null without touching IEM', async () => {
    const p = newPlace();
    const { calls } = routeFetch([R.points(404)]);
    expect(await fetchStationDaily(p, F, DATES, OFF)).toBeNull();
    expect(iemCalls(calls)).toHaveLength(0);
  });

  it('ignores a corrupt cache entry', async () => {
    const p = newPlace();
    await AsyncStorage.setItem(obsCacheKey(p), '{not json');
    routeFetch([R.points(), R.stations(), R.meta(), R.daily()]);
    expect((await fetchStationDaily(p, F, DATES, OFF))!.via).toBe('live');
  });
});
