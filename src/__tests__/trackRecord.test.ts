import AsyncStorage from '@react-native-async-storage/async-storage';
import { computeScoreboard, type Truth } from '../scoreboard';
import { MODELS } from '../sources';
import { fetchVerification } from '../verification';
import { addDays, loadTrackFor, logForecastSnapshot, type Track } from '../trackRecord/snapshots';
import { buildingLine, convertPrecip, convertTemp, fetchTrackRecord, snapshotsAsPreviousRuns } from '../trackRecord/trackRecord';
import { diurnal } from '../__fixtures__/forecast';
import { baseHi, baseLo, basePrecip, EST, forecastFetchedOn, localMs, MODEL_OFF } from '../__fixtures__/track';

const TODAY = '2026-12-29';
const NOW = localMs(TODAY, 12); // noon in Indianapolis
const F = { temp: 'F' as const };
const W = { ecmwf_ifs025: 1.4, gfs_seamless: 0.8, icon_seamless: 1.1, gem_seamless: 0.7 };
const r2 = (x: number) => Math.round(x * 100) / 100;
const range = (a: string, b: string) => {
  const out: string[] = [];
  for (let d = a; d <= b; d = addDays(d, 1)) out.push(d);
  return out;
};

// Observed (station) values the fixtures grade against.
const obsHi = (d: string) => baseHi(d, 1) + 2 + (+d.slice(8, 10) % 5 === 0 ? -3 : 0);
const obsLo = (d: string) => baseLo(d) - 1;
const obsPrecip = (d: string) => (+d.slice(8, 10) % 4 === 0 ? 0.2 : +d.slice(8, 10) % 7 === 0 ? 0.05 : 0);
const analysisHi = (d: string, id: string) => baseHi(d, 1) + MODEL_OFF[id] + 2;

// Snapshot the forecast every day from `first` to `last` (inclusive), as the app would on each visit.
async function captureDays(p: { name: string; lat: number; lon: number }, first: string, last: string, unit: 'F' | 'C' = 'F') {
  for (const on of range(first, last)) await logForecastSnapshot(p, unit, forecastFetchedOn(on, { unit }), localMs(on, 8));
}

// The Open-Meteo Previous Runs response the same forecasts would have produced for `dates`, built
// independently from the fixture functions, with leads present only where a capture existed.
function previousRunsFor(dates: string[], firstCapture: string, lastCapture: string) {
  const hourly: Record<string, (string | number | null)[]> = { time: [] };
  const push = (k: string, v: string | number | null) => (hourly[k] ??= []).push(v);
  for (const d of dates) {
    const has = (lead: number) => addDays(d, -lead) >= firstCapture && addDays(d, -lead) <= lastCapture;
    for (let h = 0; h < 24; h++) {
      push('time', `${d}T${String(h).padStart(2, '0')}:00`);
      for (const m of MODELS) {
        const off = MODEL_OFF[m.id];
        for (const lead of [1, 3]) {
          push(`temperature_2m_previous_day${lead}_${m.id}`, has(lead) ? r2(diurnal(d, baseLo(d) + off, baseHi(d, lead) + off)[h].temp!) : null);
          // spread over the afternoon: only the day's total matters
          push(`precipitation_previous_day${lead}_${m.id}`, has(lead) ? (h === 14 || h === 17 ? basePrecip(d, m.id) / 2 : 0) : null);
        }
        push(`temperature_2m_${m.id}`, diurnal(d, baseLo(d) + off - 1, analysisHi(d, m.id))[h].temp!);
        push(`precipitation_${m.id}`, h === 12 ? basePrecip(d, m.id) : 0);
      }
    }
  }
  return { hourly, utc_offset_seconds: EST };
}
const analysisFrom = (prev: ReturnType<typeof previousRunsFor>) => {
  const hourly: Record<string, any[]> = { time: prev.hourly.time };
  for (const m of MODELS) for (const k of ['temperature_2m', 'precipitation']) hourly[`${k}_${m.id}`] = prev.hourly[`${k}_${m.id}`];
  return { hourly, utc_offset_seconds: EST };
};
const truthFor = (dates: string[]): Truth => ({
  label: 'Test Field (KTST) official daily obs',
  estimated: false,
  byDate: new Map(dates.map((d) => [d, { hi: obsHi(d), lo: obsLo(d), precip: obsPrecip(d) }])),
});
const strip = (sb: any) => ({ ...sb, updated: 0 });

let lat = 30;
const place = (name = 'Testville') => ({ name, lat: (lat += 0.5), lon: -86.1 }); // fresh NWS cache + track per test

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

describe('snapshotsAsPreviousRuns: the device path grades exactly like the Previous Runs backfill', () => {
  const first = addDays(TODAY, -24);
  const last = addDays(TODAY, -1);
  const dates = range(addDays(first, 1), last); // every completed day with at least a lead-1 snapshot
  let track: Track;
  beforeEach(async () => {
    const p = place();
    await captureDays(p, first, last);
    track = (await loadTrackFor(p))!;
  });

  it('station truth: identical rows, peak correction and 10/30-day stats (weighted consensus)', () => {
    const prev = computeScoreboard(previousRunsFor(dates, first, last), truthFor(dates), F, W, 'X', TODAY)!;
    const dev = computeScoreboard(snapshotsAsPreviousRuns(track, null, F, TODAY), truthFor(dates), F, W, 'X', TODAY)!;
    expect(dev.rows).toHaveLength(dates.length);
    expect(dev.cal).not.toBeNull();
    expect(dev.w10.precip.hits + dev.w10.precip.misses + dev.w10.precip.falseAlarms + dev.w10.precip.correctDry).toBe(10);
    expect(dev.w30.lead3.n).toBe(dates.length - 2); // day 3 only exists from the third captured target day
    expect(strip(dev)).toEqual(strip(prev));
  });

  it('estimated truth (no station): uses the Forecast API recent past the same way', () => {
    const pr = previousRunsFor(dates, first, last);
    const prev = computeScoreboard(pr, null, F, undefined, 'X', TODAY)!;
    const dev = computeScoreboard(snapshotsAsPreviousRuns(track, analysisFrom(pr), F, TODAY), null, F, undefined, 'X', TODAY)!;
    expect(dev.estimated).toBe(true);
    expect(strip(dev)).toEqual(strip(prev));
  });

  it('skips today and anything not yet captured', () => {
    const shape = snapshotsAsPreviousRuns(track, null, F, TODAY);
    const days = new Set((shape.hourly.time as string[]).map((t) => t.slice(0, 10)));
    expect([...days]).toEqual(dates);
    expect(shape.utc_offset_seconds).toBe(EST);
  });

  it('grades snapshots saved in the other unit (°C saved, °F shown) to within rounding, rain calls intact', async () => {
    const p = place();
    await captureDays(p, first, last, 'C');
    const c = (await loadTrackFor(p))!;
    expect(c.days[last][1]!.u).toBe('C');
    const a = computeScoreboard(snapshotsAsPreviousRuns(track, null, F, TODAY), truthFor(dates), F, W, 'X', TODAY)!;
    const b = computeScoreboard(snapshotsAsPreviousRuns(c, null, F, TODAY), truthFor(dates), F, W, 'X', TODAY)!;
    b.rows.forEach((r, i) => {
      expect(r.fcRaw[1]!.hi!).toBeCloseTo(a.rows[i].fcRaw[1]!.hi!, 1);
      expect(r.fcRaw[1]!.wetShare).toBe(a.rows[i].fcRaw[1]!.wetShare);
    });
    expect(b.w30.precip).toEqual(a.w30.precip);
  });

  it('converts units so the wet threshold survives the round trip', () => {
    expect(convertPrecip(0.01, 'F', 'C')).toBe(0.25);
    expect(convertPrecip(0.25, 'C', 'F')).toBe(0.01);
    expect(convertTemp(212, 'F', 'C')).toBe(100);
    expect(convertTemp(-40, 'C', 'F')).toBe(-40);
    expect(convertTemp(51.3, 'F', 'F')).toBe(51.3);
  });
});

// --- fetchTrackRecord / fetchVerification with a mocked network ---
type Net = { station?: boolean; prev?: any; analysis?: boolean; nwsObs?: (d: string, h: number) => number | null };
function mockFetch(net: Net = {}) {
  const { station = true, prev = null, analysis = true } = net;
  const calls: string[] = [];
  globalThis.fetch = jest.fn(async (input: any) => {
    const url = String(input);
    calls.push(url);
    const ok = (body: any) => ({ ok: true, status: 200, json: async () => body });
    const fail = { ok: false, status: 400, json: async () => ({ error: true, reason: 'not in your plan' }) };
    if (url.includes('previous-runs-api.open-meteo.com')) return prev ? ok(prev) : fail;
    if (url.startsWith('https://api.weather.gov/points/')) return station ? ok({ properties: { observationStations: 'https://api.weather.gov/gridpoints/TST/1,1/stations' } }) : fail;
    if (url.endsWith('/stations')) return ok({ features: [{ properties: { stationIdentifier: 'KTST', name: 'Test Field' } }] });
    if (url.startsWith('https://api.weather.gov/stations/KTST/observations')) {
      const features = [];
      for (const d of range(addDays(TODAY, -8), TODAY)) {
        for (let h = 0; h < 24; h++) {
          const v = net.nwsObs?.(d, h);
          if (v != null && localMs(d, h) <= NOW) features.push({ properties: { timestamp: new Date(localMs(d, h)).toISOString(), temperature: { value: ((v - 32) * 5) / 9 } } });
        }
      }
      return ok({ features });
    }
    if (url.startsWith('https://mesonet.agron.iastate.edu/api/1/station/TST.json')) return ok({ data: [{ network: 'IN_ASOS' }] });
    if (url.startsWith('https://mesonet.agron.iastate.edu/api/1/daily.json')) {
      const q = new URL(url).searchParams;
      const ym = `${q.get('year')}-${String(q.get('month')).padStart(2, '0')}`;
      const days = range(`${ym}-01`, `${ym}-31`).filter((d) => d.startsWith(ym) && d <= TODAY);
      return ok({ data: days.map((d) => ({ date: d, max_tmpf: obsHi(d), min_tmpf: obsLo(d), precip: obsPrecip(d) })) });
    }
    if (url.startsWith('https://api.open-meteo.com/v1/forecast')) {
      if (!analysis) return fail;
      const q = new URL(url).searchParams;
      const days = range(addDays(TODAY, -Number(q.get('past_days'))), TODAY);
      const a = analysisFrom(previousRunsFor(days, TODAY, TODAY));
      // same data, GMT labels when asked (verification works in UTC hours)
      if (q.get('timezone') === 'GMT') a.hourly.time = a.hourly.time.map((t: string) => new Date(Date.parse(t + ':00Z') - EST * 1000).toISOString().slice(0, 16));
      return ok(a);
    }
    return fail;
  }) as any;
  return calls;
}
const prevRunsCalls = (calls: string[]) => calls.filter((u) => u.includes('previous-runs'));

describe('fetchTrackRecord', () => {
  it('cold start with nothing saved: says so, without any network call', async () => {
    const calls = mockFetch();
    const tr = await fetchTrackRecord(place(), F, undefined, { backfill: false, now: NOW });
    expect(tr).toMatchObject({ basis: 'device', sb: null, progress: { graded: 0, need: 7, pending: 0, since: null, checked: true } });
    expect(calls).toHaveLength(0);
  });

  it('counts graded days while building, then grades once 7 days are in', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -4), addDays(TODAY, -1)); // lead-1 for the last 3 completed days
    let calls = mockFetch();
    let tr = await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW });
    expect(tr.basis).toBe('device');
    expect(tr.sb).toBeNull();
    expect(tr.progress).toEqual({ graded: 3, need: 7, pending: 3, since: addDays(TODAY, -3), checked: true });
    expect(buildingLine(tr.progress)).toBe('Building your track record here: 3 of 7 days so far.');
    expect(prevRunsCalls(calls)).toHaveLength(0);
    expect(calls.some((u) => u.includes('mesonet.agron.iastate.edu/api/1/daily.json'))).toBe(true);

    await captureDays(p, addDays(TODAY, -12), addDays(TODAY, -5));
    calls = mockFetch();
    tr = await fetchTrackRecord(p, F, W, { backfill: false, now: NOW });
    expect(tr.progress.graded).toBe(11);
    expect(tr.sb).not.toBeNull();
    expect(tr.sb!.truth).toBe('Test Field (KTST) official daily obs');
    expect(tr.sb!.rows.map((r) => r.date)).toEqual(range(addDays(TODAY, -11), addDays(TODAY, -1)));
    expect(tr.sb!.w10.lead1.n).toBe(10);
    expect(tr.sb!.cal).not.toBeNull(); // peak correction learned on-device
    expect(prevRunsCalls(calls)).toHaveLength(0);
  });

  it('caches for 6 hours, but a newly completed day recomputes', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -9), addDays(TODAY, -1));
    mockFetch();
    const a = await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW });
    const calls = mockFetch();
    const b = await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW + 3600e3 });
    expect(calls).toHaveLength(0);
    expect(b.sb!.rows).toHaveLength(a.sb!.rows.length);
    // next morning: today's lead-1 day is now complete
    const tomorrow = addDays(TODAY, 1);
    await captureDays(p, TODAY, TODAY);
    const calls2 = mockFetch();
    const c = await fetchTrackRecord(p, F, undefined, { backfill: false, now: localMs(tomorrow, 8) });
    expect(calls2.length).toBeGreaterThan(0);
    expect(c.sb!.rows).toHaveLength(a.sb!.rows.length + 1);
  });

  it('outside the US: estimated truth from the Forecast API past_days (Standard plan), never Previous Runs', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -9), addDays(TODAY, -1));
    const calls = mockFetch({ station: false });
    const tr = await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW });
    expect(tr.sb!.estimated).toBe(true);
    expect(tr.sb!.truth).toMatch(/estimated/);
    const om = calls.filter((u) => u.startsWith('https://api.open-meteo.com/v1/forecast'));
    expect(om).toHaveLength(1);
    expect(om[0]).toContain('past_days=9');
    expect(prevRunsCalls(calls)).toHaveLength(0);
    expect(tr.sb!.rows[0].obsHi).toBeCloseTo(baseHi(tr.sb!.rows[0].date, 1) + 2 + 3.5 / 4, 6); // mean of the models' analysis highs
  });

  it('offline: reports that it could not check, and does not cache', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -5), addDays(TODAY, -1));
    mockFetch({ station: false, analysis: false });
    const tr = await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW });
    expect(tr.progress).toMatchObject({ graded: 0, checked: false });
    const calls = mockFetch();
    expect((await fetchTrackRecord(p, F, undefined, { backfill: false, now: NOW })).progress).toMatchObject({ graded: 4, checked: true });
    expect(calls.length).toBeGreaterThan(0);
  });

  it('backfill allowed: uses Previous Runs when it works (31 days at once, even with nothing saved)', async () => {
    const dates = range(addDays(TODAY, -31), addDays(TODAY, -1));
    const calls = mockFetch({ prev: previousRunsFor(dates, addDays(TODAY, -40), TODAY) });
    const tr = await fetchTrackRecord(place(), F, undefined, { backfill: true, now: NOW });
    expect(tr.basis).toBe('previous-runs');
    expect(tr.sb!.rows).toHaveLength(31);
    expect(prevRunsCalls(calls)).toHaveLength(1);
  });

  it("backfill allowed but the plan doesn't include it: falls back to the device track record", async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -9), addDays(TODAY, -1));
    const calls = mockFetch({ prev: null });
    const tr = await fetchTrackRecord(p, F, undefined, { backfill: true, now: NOW });
    expect(prevRunsCalls(calls)).toHaveLength(1);
    expect(tr.basis).toBe('device');
    expect(tr.sb!.rows).toHaveLength(8);
  });
});

describe('fetchVerification on-device (model weighting without Previous Runs)', () => {
  // station truth = the base forecast + 0.5F, so each model's error is its fixed offset minus 0.5
  const truth = (d: string, h: number) => diurnal(d, baseLo(d), baseHi(d, 1))[h].temp! + 0.5;

  it("scores the saved 1-day-ahead hourly temps against the station's hourly obs", async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -5), addDays(TODAY, -1)); // lead-1 for TODAY-4 .. TODAY
    const calls = mockFetch({ nwsObs: truth });
    const v = (await fetchVerification(p, F, { backfill: false }))!;
    expect(prevRunsCalls(calls)).toHaveLength(0);
    expect(v.truth).toBe('Test Field (KTST) observations');
    expect(v.days).toBe(5);
    expect(v.scores.map((s) => s.id)).toEqual(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless']);
    const by = Object.fromEntries(v.scores.map((s) => [s.id, s]));
    // saved temps are rounded to 0.01, hence 2 decimals
    expect(by.ecmwf_ifs025.mae).toBeCloseTo(0.5, 2);
    expect(by.ecmwf_ifs025.bias).toBeCloseTo(-0.5, 2);
    expect(by.gfs_seamless.bias).toBeCloseTo(1, 2);
    expect(by.icon_seamless.mae).toBeCloseTo(1.5, 2);
    expect(by.gem_seamless.bias).toBeCloseTo(2.5, 2);
    expect(v.weights.ecmwf_ifs025).toBeGreaterThan(v.weights.gem_seamless);
    expect(by.gfs_seamless.n).toBe(4 * 24 + 13); // 4 full days + 00:00..12:00 today, local
    const ws = Object.values(v.weights);
    expect(ws.reduce((a, b) => a + b, 0) / ws.length).toBeCloseTo(1, 10);
  });

  it('waits for about 3 days of saved forecasts before weighting', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -2), addDays(TODAY, -1)); // lead-1 for yesterday + today so far
    mockFetch({ nwsObs: truth });
    expect(await fetchVerification(p, F, { backfill: false })).toBeNull();
    expect(await fetchVerification(place(), F, { backfill: false })).toBeNull(); // nothing saved at all
  });

  it('outside the US: estimated truth from the Forecast API past_days in GMT', async () => {
    const p = place();
    await captureDays(p, addDays(TODAY, -5), addDays(TODAY, -1));
    const calls = mockFetch({ station: false });
    const v = (await fetchVerification(p, F, { backfill: false }))!;
    const om = calls.filter((u) => u.startsWith('https://api.open-meteo.com/v1/forecast'));
    expect(om).toHaveLength(1);
    expect(om[0]).toContain('timezone=GMT');
    expect(om[0]).toContain('hourly=temperature_2m&');
    expect(prevRunsCalls(calls)).toHaveLength(0);
    expect(v.truth).toBe('blended model analysis (no station obs here)');
    expect(v.scores).toHaveLength(4);
    expect(v.scores[0].n).toBe(4 * 24 + 13);
  });
});
