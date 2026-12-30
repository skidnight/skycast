// The identifying User-Agent: present on every native request (Open-Meteo forecast + geocoding, NWS,
// MET Norway, NWS alerts), never set on web (browsers forbid it and it would force a CORS preflight).
import AsyncStorage from '@react-native-async-storage/async-storage';
import appJson from '../../app.json';
import { fetchNwsAlerts } from '../alerts/nws';
import { fetchJson } from '../http';
import { fetchAll, searchPlaces } from '../sources';
import { fetchRecentAnalysis } from '../trackRecord/trackRecord';
import { fetchVerification } from '../verification';
import { CONTACT_EMAIL, USER_AGENT, withUserAgent } from '../userAgent';
import { MET, metNoCompact, NWS_FORECAST, NWS_POINT, NWS_POINTS, nwsForecast, OM_FORECAST, OM_GEOCODING, openMeteoForecast, providerFetch } from '../__fixtures__/providers';

const NOW = Date.parse('2026-12-30T17:00:00Z');
const EST = -5 * 3600;
let lat = 30;
const place = () => ({ name: 'Testville', lat: (lat += 0.37), lon: -86.16 }); // fresh NWS /points cache per test
const routes = () =>
  providerFetch([
    [OM_FORECAST, { body: openMeteoForecast(NOW, EST) }],
    [OM_GEOCODING, { body: { results: [{ name: 'Paris', latitude: 48.85, longitude: 2.35, country_code: 'FR', admin1: 'Île-de-France' }] } }],
    [MET, { body: metNoCompact(NOW, EST) }],
    [NWS_POINTS, { body: NWS_POINT }],
    [NWS_FORECAST, { body: nwsForecast(NOW, EST) }],
    [/\/alerts\/active/, { body: { features: [] } }],
  ]);
const ua = (h: Record<string, string> | undefined) => h?.['User-Agent'];

const doc = (globalThis as any).document;
const asWeb = () => ((globalThis as any).document = {});
beforeEach(async () => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  await AsyncStorage.clear();
});
afterEach(() => {
  jest.restoreAllMocks();
  (globalThis as any).document = doc;
});

describe('USER_AGENT', () => {
  it('names the app + version and how to reach us', () => {
    expect(USER_AGENT).toBe(`SkyCast/${appJson.expo.version} (+https://skycast.vectorforgehq.app; Ethan@vectorforgehq.app)`);
    expect(CONTACT_EMAIL).toBe('Ethan@vectorforgehq.app');
  });

  it('withUserAgent adds it on native only, without clobbering or mutating the caller', () => {
    const h = { Accept: 'application/geo+json' };
    expect(withUserAgent(h)).toEqual({ Accept: 'application/geo+json', 'User-Agent': USER_AGENT });
    expect(h).toEqual({ Accept: 'application/geo+json' });
    expect(withUserAgent(undefined)).toEqual({ 'User-Agent': USER_AGENT });
    expect(withUserAgent({ 'user-agent': 'custom' })).toEqual({ 'user-agent': 'custom' });
    asWeb();
    expect(withUserAgent(h)).toBe(h);
    expect(withUserAgent(undefined)).toBeUndefined();
  });
});

describe('every native request carries it; web requests never do', () => {
  it('native: Open-Meteo (forecast, geocoding, past_days, Previous Runs), MET Norway, NWS (keeping Accept), alerts, IEM', async () => {
    const calls = routes();
    const p = place();
    await fetchAll(p, { temp: 'F' });
    await searchPlaces('Paris');
    await fetchNwsAlerts(p);
    await fetchRecentAnalysis(p, { temp: 'F' }, 3); // track record's estimated truth outside the US
    await fetchVerification(p, { temp: 'F' }, { backfill: true }); // Previous Runs backfill
    await fetchJson('https://mesonet.agron.iastate.edu/api/1/station/IND.json').catch(() => {}); // IEM goes through fetchJson
    const hosts = new Set(calls.map((c) => new URL(c.url).host));
    for (const h of ['api.open-meteo.com', 'geocoding-api.open-meteo.com', 'previous-runs-api.open-meteo.com', 'api.met.no', 'api.weather.gov', 'mesonet.agron.iastate.edu']) {
      expect(hosts).toContain(h);
    }
    expect(calls.some((c) => c.url.includes('past_days=3'))).toBe(true);
    for (const c of calls) expect([c.url, ua(c.headers)]).toEqual([c.url, USER_AGENT]);
    for (const c of calls.filter((x) => x.url.startsWith('https://api.weather.gov/'))) expect(c.headers?.Accept).toBe('application/geo+json');
  });

  it('web: no User-Agent header anywhere (NWS still gets Accept)', async () => {
    asWeb();
    const calls = routes();
    const p = place();
    await fetchAll(p, { temp: 'F' });
    await searchPlaces('Paris');
    await fetchNwsAlerts(p);
    expect(calls.length).toBeGreaterThan(4);
    for (const c of calls) expect(Object.keys(c.headers ?? {}).map((k) => k.toLowerCase())).not.toContain('user-agent');
    for (const c of calls.filter((x) => x.url.startsWith('https://api.weather.gov/'))) expect(c.headers).toEqual({ Accept: 'application/geo+json' });
  });
});
