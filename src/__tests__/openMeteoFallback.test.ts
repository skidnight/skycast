// Open-Meteo refused or paused: the app still shows a forecast built from the other sources, says so,
// stops calling Open-Meteo for the cooldown, keeps MET Norway out of the background refresh, falls back to
// the device geocoder for city search, and skips (rather than breaks) grading that needs Open-Meteo.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { agreementSummary, consensusDaily, consensusHourly } from '../consensus';
import { activeCooldown, fallbackNotice, rememberUtcOffset } from '../openMeteoGate';
import { DEVICE_SEARCH_NOTE, SEARCH_UNAVAILABLE, searchPlacesWithFallback, type DeviceGeocoder } from '../placeSearch';
import { hourlyNote, reconciles } from '../reconcile';
import { fetchForecast, isModelSource, NoForecastError, shortSourceName } from '../sources';
import { fetchRecentAnalysis } from '../trackRecord/trackRecord';
import { fetchVerification } from '../verification';
import { buildTimeline, refreshWidgetsInBackground } from '../widgetData';
import { DATES, IDS, source } from '../__fixtures__/forecast';
import {
  MET,
  metNoCompact,
  NWS_FORECAST,
  NWS_HOURLY,
  NWS_POINT,
  NWS_POINTS,
  nwsForecast,
  nwsHourly,
  OM_DAILY_LIMIT,
  OM_FORECAST,
  OM_GEOCODING,
  openMeteoForecast,
  providerFetch,
  type Reply,
} from '../__fixtures__/providers';

jest.mock('../widgets/Forecast', () => ({ __esModule: true, default: { updateTimeline: jest.fn(), updateSnapshot: jest.fn(), reload: jest.fn() } }));

const NOW = Date.parse('2026-12-30T17:00:00Z'); // noon in Indianapolis
const EST = -5 * 3600;
const TODAY = '2026-12-30';
const NEXT_UTC_DAY = Date.parse('2026-12-31T00:00:00Z');
const F = { temp: 'F' as const };
let lat = 35;
const usPlace = () => ({ name: 'Testville', lat: (lat += 0.41), lon: -86.16 }); // fresh NWS /points cache per test
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

function net(over: Partial<Record<'om' | 'met' | 'points' | 'nws' | 'hourly' | 'geo', Reply>> = {}) {
  return providerFetch([
    [OM_FORECAST, over.om ?? { body: openMeteoForecast(NOW, EST) }],
    [OM_GEOCODING, over.geo ?? { body: { results: [{ name: 'Paris', latitude: 48.85, longitude: 2.35, country_code: 'FR' }] } }],
    [MET, over.met ?? { body: metNoCompact(NOW, EST) }],
    [NWS_POINTS, over.points ?? { body: NWS_POINT }],
    [NWS_HOURLY, over.hourly ?? { body: nwsHourly(NOW, EST) }],
    [NWS_FORECAST, over.nws ?? { body: nwsForecast(NOW, EST) }],
  ]);
}

beforeEach(async () => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  await AsyncStorage.clear();
});
afterEach(() => jest.restoreAllMocks());

describe('consensus with no Open-Meteo models (pure)', () => {
  const flat = (hi: number, lo: number) => Array.from({ length: 7 }, () => ({ hi, lo, pop: 20 }));
  const nws = source(IDS.nws, 'NWS (official)', flat(45, 30));
  const met = source(IDS.metno, 'MET Norway', flat(44, 31), { hourly: true });

  it('two sources: real numbers, honest confidence (never "high"), receipts still reconcile', () => {
    const days = consensusDaily([met, nws], 'F');
    expect(days.map((d) => d.date)).toEqual(DATES.slice(0, 7));
    const d = days[0];
    expect([d.hi, d.lo]).toEqual([44.5, 30.5]);
    expect(d.perSource.map((p) => p.id)).toEqual(['metno', 'nws']);
    expect(d.confidence).toBe('medium'); // 1°F apart would be "high" with 3+ sources
    expect(agreementSummary(d, 'F')).toBe('2 sources, highs within 1°F, all keep it dry');
    expect(days.every(reconciles)).toBe(true);
  });

  it('one source: "n/a" confidence and "Single source"; the hourly strip has no range and says so', () => {
    const d = consensusDaily([nws], 'F')[0];
    expect(d.confidence).toBe('n/a');
    expect(agreementSummary(d, 'F')).toBe('Single source');
    const hours = consensusHourly([met, nws], DATES[0]);
    expect(hours).toHaveLength(24);
    expect(hours.every((h) => h.n === 1 && h.tMin === h.tMax)).toBe(true);
    const note = hourlyNote(consensusDaily([met, nws], 'F')[0], hours);
    expect(note).toContain('the one source with hourly data');
    expect(note).not.toContain('models peak at different hours');
  });

  it('dates come from every source when none has the models\' 10 days (MET Norway can start tomorrow)', () => {
    const late = { ...met, daily: met.daily.slice(1) };
    expect(consensusDaily([late, nws], 'F').map((d) => d.date)).toEqual(DATES.slice(0, 7));
  });

  it('the widget timeline builds from NWS alone', () => {
    const nwsHourlySrc = { ...nws, hourly: source(IDS.ecmwf, 'x', flat(45, 30), { hourly: true }).hourly };
    const at = new Date(`${DATES[0]}T09:30:00`).getTime();
    const entries = buildTimeline({ place: { name: 'Testville', lat: 39.7, lon: -86.1 }, unit: 'F', weights: null, cal: null, updated: at }, [nwsHourlySrc], at);
    expect(entries).toHaveLength(13);
    expect(entries[0].props.days[0]).toMatchObject({ hi: 45, lo: 30, conf: 'n/a' });
    expect(entries[0].props.temp).not.toBeNull();
    expect(entries[0].props.agree).toBe('Single source');
  });
});

describe('fetchForecast when Open-Meteo refuses', () => {
  it('429 daily limit: forecast from MET Norway + NWS (with NWS hourly), a plain notice, and a cooldown to the next UTC day', async () => {
    const calls = net({ om: OM_DAILY_LIMIT });
    const fc = await fetchForecast(usPlace(), F);
    expect(ids(fc.sources)).toEqual(['metno', 'nws']);
    expect(fc.openMeteo).toEqual({ ok: false, kind: 'refused', until: NEXT_UTC_DAY });
    expect(fc.utcOffset).toBe(EST); // from NWS's own timestamps
    expect(calls.filter((c) => OM_FORECAST.test(c.url))).toHaveLength(1); // no retry of the 429
    expect(calls.some((c) => NWS_HOURLY.test(c.url))).toBe(true);
    expect((await activeCooldown())?.until).toBe(NEXT_UTC_DAY);

    const days = consensusDaily(fc.sources, 'F');
    expect(days[0].date).toBe(TODAY); // MET's partial today keeps the forecast starting today
    expect(days.length).toBeGreaterThanOrEqual(7);
    expect(days.every(reconciles)).toBe(true);
    expect(consensusHourly(fc.sources, TODAY).length).toBeGreaterThan(6);
    expect(consensusHourly(fc.sources, days[5].date).length).toBe(24); // NWS hourly fills in after MET's hourly steps end
    const notice = fallbackNotice(fc.openMeteo, fc.sources.filter((s) => !isModelSource(s)).map(shortSourceName), NOW);
    expect(notice).toMatch(/^Model forecasts \(Open-Meteo\) unavailable right now — showing MET Norway and NWS\./);
  });

  it('during the cooldown: Open-Meteo is not called at all, and the next UTC day it is again', async () => {
    let calls = net({ om: OM_DAILY_LIMIT });
    await fetchForecast(usPlace(), F);
    calls = net();
    const fc = await fetchForecast(usPlace(), F);
    expect(calls.some((c) => c.url.includes('open-meteo.com'))).toBe(false);
    expect(fc.openMeteo).toEqual({ ok: false, kind: 'cooldown', until: NEXT_UTC_DAY });
    expect(ids(fc.sources)).toEqual(['metno', 'nws']);

    jest.spyOn(Date, 'now').mockReturnValue(NEXT_UTC_DAY + 60e3);
    calls = net();
    const back = await fetchForecast(usPlace(), F);
    expect(back.openMeteo).toEqual({ ok: true });
    expect(ids(back.sources)).toEqual(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'metno', 'nws']);
    expect(calls.some((c) => NWS_HOURLY.test(c.url))).toBe(false); // only fetched when the models are missing
  });

  it('403 blocked and a timeout both fall back; only the 403 pauses Open-Meteo', async () => {
    net({ om: { status: 403, body: { error: true, reason: 'Access denied' } } });
    expect((await fetchForecast(usPlace(), F)).openMeteo).toEqual({ ok: false, kind: 'refused', until: NOW + 3600e3 });
    await AsyncStorage.clear();
    net({ om: 'neterr' });
    const fc = await fetchForecast(usPlace(), F);
    expect(fc.openMeteo).toEqual({ ok: false, kind: 'failed', until: null });
    expect(ids(fc.sources)).toEqual(['metno', 'nws']);
    expect(await activeCooldown()).toBeNull();
  });

  it('outside the US: MET Norway alone, placed with the offset Open-Meteo last gave for the place', async () => {
    const tokyo = { name: 'Tokyo', lat: 35.68, lon: 139.69 };
    await rememberUtcOffset(tokyo.lat, tokyo.lon, 9 * 3600);
    providerFetch([
      [OM_FORECAST, OM_DAILY_LIMIT],
      [MET, { body: metNoCompact(NOW, 9 * 3600) }],
      [NWS_POINTS, 404],
    ]);
    const fc = await fetchForecast(tokyo, { temp: 'C' });
    expect(ids(fc.sources)).toEqual(['metno']);
    expect(fc.utcOffset).toBe(9 * 3600);
    const d = consensusDaily(fc.sources, 'C')[0];
    expect(d.date).toBe('2026-12-31'); // 02:00 on Dec 31 in Tokyo
    expect(d.confidence).toBe('n/a');
  });

  it('nothing answers: a clear error instead of an empty screen', async () => {
    providerFetch([[OM_FORECAST, OM_DAILY_LIMIT], [MET, 503], [NWS_POINTS, 404]]);
    const e = await fetchForecast(usPlace(), F).catch((x) => x);
    expect(e).toBeInstanceOf(NoForecastError);
    expect(e.message).toMatch(/Open-Meteo\) are unavailable right now and no other source answered/);
  });
});

describe('background refresh (widgets, alerts)', () => {
  const ctx = (p: { name: string; lat: number; lon: number }) => ({ place: p, unit: 'F' as const, weights: null, cal: null, updated: NOW - 3600e3 });

  it('never calls MET Norway; with Open-Meteo paused it is NWS only and flagged for the alert check', async () => {
    const p = usPlace();
    await AsyncStorage.setItem('skycast.widget.ctx.v1', JSON.stringify(ctx(p)));
    let calls = net();
    const ok = (await refreshWidgetsInBackground())!;
    expect(calls.some((c) => MET.test(c.url))).toBe(false);
    expect(ids(ok.sources)).toEqual(['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'nws']);
    expect(ok.modelsOk).toBe(true);

    calls = net({ om: OM_DAILY_LIMIT });
    const thin = (await refreshWidgetsInBackground())!;
    expect(calls.some((c) => MET.test(c.url))).toBe(false);
    expect(ids(thin.sources)).toEqual(['nws']);
    expect(thin.sources[0].hourly.length).toBeGreaterThan(24); // the widget's "now" temp still moves
    expect(thin.modelsOk).toBe(false);
  });

  it('outside the US while Open-Meteo is paused: nothing background-safe to fetch, so no update (not an error)', async () => {
    await AsyncStorage.setItem('skycast.widget.ctx.v1', JSON.stringify(ctx({ name: 'Oslo', lat: 59.91, lon: 10.75 })));
    const calls = providerFetch([[OM_FORECAST, OM_DAILY_LIMIT], [MET, { body: metNoCompact(NOW, 3600) }], [NWS_POINTS, 404]]);
    await expect(refreshWidgetsInBackground()).resolves.toBeNull();
    expect(calls.some((c) => MET.test(c.url))).toBe(false);
  });
});

describe('city search and grading during a refusal', () => {
  const geocoder = (): DeviceGeocoder & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      available: async () => true,
      geocode: async (q) => (calls.push(q), [{ latitude: 48.8566, longitude: 2.3522 }]),
      reverse: async () => [{ city: 'Paris', region: 'Île-de-France', isoCountryCode: 'FR' }],
    };
  };

  it('native: falls back to the device geocoder; web: says search is unavailable', async () => {
    net({ geo: OM_DAILY_LIMIT });
    const geo = geocoder();
    expect(await searchPlacesWithFallback('Paris', { platform: 'ios', geocoder: geo })).toEqual({
      places: [{ name: 'Paris', lat: 48.8566, lon: 2.3522, admin1: 'Île-de-France', country: 'FR' }],
      note: DEVICE_SEARCH_NOTE,
    });
    // now in cooldown: no Open-Meteo request, straight to the device
    const calls = net();
    await searchPlacesWithFallback('Lyon', { platform: 'android', geocoder: geo });
    expect(calls.some((c) => c.url.includes('open-meteo.com'))).toBe(false);
    expect(geo.calls).toEqual(['Paris', 'Lyon']);
    expect(await searchPlacesWithFallback('Paris', { platform: 'web', geocoder: geo })).toEqual({ places: [], note: SEARCH_UNAVAILABLE });
    // Android without the location permission: no prompt just to search, a message instead
    expect(await searchPlacesWithFallback('Nice', { platform: 'android', geocoder: { ...geocoder(), available: async () => false } })).toEqual({ places: [], note: SEARCH_UNAVAILABLE });
  });

  it('a network error is not a refusal: no device fallback, no message (as before)', async () => {
    net({ geo: 'neterr' });
    const geo = geocoder();
    expect(await searchPlacesWithFallback('Paris', { platform: 'ios', geocoder: geo })).toEqual({ places: [], note: null });
    expect(geo.calls).toEqual([]);
  });

  it('grading that needs Open-Meteo skips quietly while it is paused', async () => {
    net({ om: OM_DAILY_LIMIT });
    await fetchForecast(usPlace(), F); // starts the cooldown
    const calls = net();
    const paris = { name: 'Paris', lat: 48.85, lon: 2.35 };
    await expect(fetchRecentAnalysis(paris, F, 10)).resolves.toBeNull();
    await expect(fetchVerification(paris, F, { backfill: true })).resolves.toBeNull();
    expect(calls.some((c) => c.url.includes('open-meteo.com'))).toBe(false);
  });
});
