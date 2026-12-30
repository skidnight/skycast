// City search. Open-Meteo's Geocoding API is the normal path (GeoNames place names; works on web too).
// When Open-Meteo refuses, or is paused after a refusal (openMeteoGate.ts), native builds fall back to the
// device's own geocoder (expo-location geocodeAsync/reverseGeocodeAsync: Apple's CLGeocoder on iOS, the
// platform Geocoder on Android) and the web build says search is unavailable. A plain network error keeps
// the old behaviour (no results), since the device geocoder needs the network too.
import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { isRefusal } from './openMeteoGate';
import { searchPlaces, type Place } from './sources';

export type SearchResult = { places: Place[]; note: string | null };

export const SEARCH_UNAVAILABLE = 'City search is unavailable right now. Use 📍 My location or a saved place, or try again later.';
export const DEVICE_SEARCH_NOTE = "Results from your device's map search (Open-Meteo's city search is unavailable right now).";
// iOS's geocoder reports "no result" as an error, so a failure here usually just means no match
export const DEVICE_NO_MATCH = "No matches from your device's map search (Open-Meteo's city search is unavailable right now).";
const DEVICE_MIN_CHARS = 3; // the device geocoder is rate-limited: don't spend it on one or two letters
const DEVICE_MAX_RESULTS = 3;

// The slice of expo-location used here (injectable for tests).
export type DeviceGeocoder = {
  available(): Promise<boolean>;
  geocode(q: string): Promise<{ latitude: number; longitude: number }[]>;
  reverse(c: { latitude: number; longitude: number }): Promise<{ city?: string | null; name?: string | null; region?: string | null; isoCountryCode?: string | null }[]>;
};

export const expoGeocoder: DeviceGeocoder = {
  // Android's geocoder needs the location permission (versioned Expo docs, SDK 58). We never prompt for it
  // just to search; iOS (CLGeocoder) works without it.
  available: async () => Platform.OS === 'ios' || (Platform.OS === 'android' && (await Location.getForegroundPermissionsAsync()).granted),
  geocode: (q) => Location.geocodeAsync(q),
  reverse: (c) => Location.reverseGeocodeAsync(c),
};

export async function deviceSearch(query: string, geo: DeviceGeocoder): Promise<Place[]> {
  const hits = (await geo.geocode(query.trim())).slice(0, DEVICE_MAX_RESULTS);
  const places = await Promise.all(
    hits.map(async (h): Promise<Place> => {
      const a = (await geo.reverse({ latitude: h.latitude, longitude: h.longitude }).catch(() => []))[0];
      return {
        name: a?.city || a?.name || query.trim(),
        lat: h.latitude,
        lon: h.longitude,
        ...(a?.region ? { admin1: a.region } : {}),
        ...(a?.isoCountryCode ? { country: a.isoCountryCode } : {}),
      };
    }),
  );
  const seen = new Set<string>();
  return places.filter((p) => {
    const k = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
    return !seen.has(k) && !!seen.add(k);
  });
}

export async function searchPlacesWithFallback(query: string, opts: { platform?: string; geocoder?: DeviceGeocoder } = {}): Promise<SearchResult> {
  try {
    return { places: await searchPlaces(query), note: null };
  } catch (e) {
    if (!isRefusal(e)) return { places: [], note: null }; // offline / timeout: nothing to show, as before
  }
  if ((opts.platform ?? Platform.OS) === 'web') return { places: [], note: SEARCH_UNAVAILABLE };
  if (query.trim().length < DEVICE_MIN_CHARS) return { places: [], note: null };
  const geo = opts.geocoder ?? expoGeocoder;
  if (!(await geo.available().catch(() => false))) return { places: [], note: SEARCH_UNAVAILABLE };
  try {
    const places = await deviceSearch(query, geo);
    return { places, note: places.length ? DEVICE_SEARCH_NOTE : DEVICE_NO_MATCH };
  } catch {
    return { places: [], note: DEVICE_NO_MATCH };
  }
}
