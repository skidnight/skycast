import { fetchVerification } from '../verification';
import { MODELS } from '../sources';

// Fixed clock: 2026-12-29 12:00 UTC. Previous Runs returns 7 past days + today in GMT.
const NOW = Date.UTC(2026, 11, 29, 12);
const START = Date.UTC(2026, 11, 22);
const HOURS = 8 * 24;
const iso = (ms: number) => new Date(ms).toISOString();
const obsF = (k: number) => 30 + 10 * Math.sin((2 * Math.PI * k) / 24); // truth, deg F, hour k since START

// model id -> forecast offset from truth (null = model has no data)
const OFFSET: Record<string, number | null> = { ecmwf_ifs025: 0.5, gfs_seamless: 1, icon_seamless: -3, gem_seamless: null };

function previousRuns(offset = OFFSET) {
  const hourly: Record<string, (string | number | null)[]> = { time: [] };
  for (let k = 0; k < HOURS; k++) {
    hourly.time.push(iso(START + k * 36e5).slice(0, 16)); // "YYYY-MM-DDTHH:MM" in GMT
    for (const m of MODELS) {
      const off = offset[m.id];
      (hourly[`temperature_2m_previous_day1_${m.id}`] ??= []).push(off == null ? null : obsF(k) + off);
      (hourly[`temperature_2m_${m.id}`] ??= []).push(obsF(k)); // model analysis = truth here
    }
  }
  return { hourly };
}

// NWS observations (deg C) for every hour up to NOW, plus a decoy 25 min off the hour that must lose
// to the on-the-hour reading, and a reading 4 min before the hour that should snap forward.
function observations() {
  const features: any[] = [];
  const startObs = NOW - 7 * 864e5;
  for (let t = startObs; t <= NOW; t += 36e5) {
    const k = (t - START) / 36e5;
    const ts = k % 24 === 6 ? t - 4 * 60e3 : t; // 06Z reading arrives at 05:56
    features.push({ properties: { timestamp: iso(ts), temperature: { value: ((obsF(k) - 32) * 5) / 9 } } });
    features.push({ properties: { timestamp: iso(t + 25 * 60e3), temperature: { value: 99 } } }); // decoy
  }
  return { features };
}

type Routes = { prev?: any; points?: boolean; obs?: any };
function mockFetch({ prev = previousRuns(), points = true, obs = observations() }: Routes = {}) {
  const calls: string[] = [];
  globalThis.fetch = jest.fn(async (input: any) => {
    const url = String(input);
    calls.push(url);
    const ok = (body: any) => ({ ok: true, status: 200, json: async () => body });
    const fail = { ok: false, status: 404, json: async () => ({}) };
    if (url.startsWith('https://previous-runs-api.open-meteo.com/')) return prev ? ok(prev) : fail;
    if (url.startsWith('https://api.weather.gov/points/')) return points ? ok({ properties: { observationStations: 'https://api.weather.gov/gridpoints/TST/1,1/stations' } }) : fail;
    if (url.endsWith('/stations')) return ok({ features: [{ properties: { stationIdentifier: 'KTST', name: 'Test Field' } }] });
    if (url.startsWith('https://api.weather.gov/stations/KTST/observations')) return ok(obs);
    return fail;
  }) as any;
  return calls;
}

// nwsPoint caches per location, so every test uses its own coordinates.
let lat = 40;
const place = () => ({ name: 'Test', lat: (lat += 0.5), lon: -86 });

beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
afterEach(() => jest.restoreAllMocks());

describe('fetchVerification', () => {
  it('scores each model against station obs: MAE, bias, best first, models without data dropped', async () => {
    const calls = mockFetch();
    const v = (await fetchVerification(place(), { temp: 'F' }))!;
    expect(v.truth).toBe('Test Field (KTST) observations');
    expect(v.scores.map((s) => s.id)).toEqual(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless']);
    const [ec, gfs, icon] = v.scores;
    expect(ec.mae).toBeCloseTo(0.5, 6);
    expect(gfs.bias).toBeCloseTo(1, 6);
    expect(icon.mae).toBeCloseTo(3, 6);
    expect(icon.bias).toBeCloseTo(-3, 6);
    // only hours with an observation and not after "now": the last 7 days, both ends included
    expect(ec.n).toBe(7 * 24 + 1);
    expect(calls[0]).toContain('temperature_2m_previous_day1');
  });

  it('weights by inverse error, floored at 1F, normalised to a mean of 1', async () => {
    mockFetch();
    const v = (await fetchVerification(place(), { temp: 'F' }))!;
    // raw = 1/max(0.5,1)=1, 1/1=1, 1/3 -> mean 7/9
    expect(v.weights.ecmwf_ifs025).toBeCloseTo(9 / 7, 6);
    expect(v.weights.gfs_seamless).toBeCloseTo(9 / 7, 6);
    expect(v.weights.icon_seamless).toBeCloseTo(3 / 7, 6);
    const ws = Object.values(v.weights);
    expect(ws.reduce((a, b) => a + b, 0) / ws.length).toBeCloseTo(1, 10);
    expect(v.weights.gem_seamless).toBeUndefined();
  });

  it('falls back to the blended model analysis when there is no NWS station', async () => {
    mockFetch({ points: false });
    const v = (await fetchVerification(place(), { temp: 'F' }))!;
    expect(v.truth).toMatch(/blended model analysis/);
    expect(v.scores[0].mae).toBeCloseTo(0.5, 6);
    expect(v.scores[0].n).toBe(7 * 24 + 13); // analysis exists for every past hour, up to and including 12:00 today
    expect(v.scores.find((s) => s.id === 'icon_seamless')!.bias).toBeCloseTo(-3, 6);
  });

  it('returns null when fewer than two models can be scored, or the API fails', async () => {
    mockFetch({ prev: previousRuns({ ecmwf_ifs025: 1, gfs_seamless: null, icon_seamless: null, gem_seamless: null }) });
    expect(await fetchVerification(place(), { temp: 'F' })).toBeNull();
    mockFetch({ prev: null });
    expect(await fetchVerification(place(), { temp: 'F' })).toBeNull();
  });
});
