import { openMeteoUrl } from '../sources';
import { activeCredits } from '../appInfo';

describe('openMeteoUrl', () => {
  it('leaves URLs exactly as they are without a key (free, non-commercial hosts)', () => {
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=1&longitude=2';
    expect(openMeteoUrl(u, undefined)).toBe(u);
    expect(openMeteoUrl(u, '')).toBe(u);
  });

  it('switches every Open-Meteo host to its customer- host and appends the key', () => {
    expect(openMeteoUrl('https://api.open-meteo.com/v1/forecast?latitude=1', 'k1')).toBe('https://customer-api.open-meteo.com/v1/forecast?latitude=1&apikey=k1');
    expect(openMeteoUrl('https://previous-runs-api.open-meteo.com/v1/forecast?a=b', 'k1')).toBe(
      'https://customer-previous-runs-api.open-meteo.com/v1/forecast?a=b&apikey=k1',
    );
    expect(openMeteoUrl('https://geocoding-api.open-meteo.com/v1/search?name=Indy', 'k1')).toBe(
      'https://customer-geocoding-api.open-meteo.com/v1/search?name=Indy&apikey=k1',
    );
  });

  it('url-encodes the key, handles URLs without a query, and ignores other hosts', () => {
    expect(openMeteoUrl('https://api.open-meteo.com/v1/forecast', 'a b&c')).toBe('https://customer-api.open-meteo.com/v1/forecast?apikey=a%20b%26c');
    expect(openMeteoUrl('https://api.weather.gov/points/1,2', 'k1')).toBe('https://api.weather.gov/points/1,2');
  });

  it('uses the free hosts in tests/builds where EXPO_PUBLIC_OPEN_METEO_API_KEY is unset', () => {
    expect(process.env.EXPO_PUBLIC_OPEN_METEO_API_KEY).toBeUndefined();
    expect(openMeteoUrl('https://api.open-meteo.com/v1/forecast?x=1')).toBe('https://api.open-meteo.com/v1/forecast?x=1');
  });
});

describe('credits', () => {
  it('credits Open-Meteo with its required line and lists keyed sources only when enabled', () => {
    const names = activeCredits().map((c) => c.name);
    expect(activeCredits().find((c) => c.name === 'Open-Meteo')?.line).toBe('Weather data by Open-Meteo.com');
    for (const n of ['ECMWF', 'NOAA NCEP', 'Deutscher Wetterdienst (DWD)', 'Environment and Climate Change Canada', 'MET Norway', 'NOAA National Weather Service', 'Iowa Environmental Mesonet', 'RainViewer', 'Esri']) {
      expect(names).toContain(n);
    }
    expect(names).not.toContain('Pirate Weather');
    expect(names).not.toContain('Tomorrow.io');
    for (const c of activeCredits()) expect(c.url).toMatch(/^https:\/\//);
  });
});
