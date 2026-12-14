// Saved locations + preferences, persisted with AsyncStorage (localStorage on web).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Place } from './sources';

const K = { saved: 'skycast.saved.v1', prefs: 'skycast.prefs.v1' };

export type Prefs = { unit: 'F' | 'C'; lastPlace?: Place; weightByAccuracy: boolean };
export const DEFAULT_PREFS: Prefs = { unit: 'F', weightByAccuracy: true };

async function read<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
}

export const placeKey = (p: Place) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;

export async function loadSaved(): Promise<Place[]> {
  try {
    const v = await AsyncStorage.getItem(K.saved);
    return v ? (JSON.parse(v) as Place[]) : [];
  } catch {
    return [];
  }
}
export const storeSaved = (places: Place[]) => AsyncStorage.setItem(K.saved, JSON.stringify(places)).catch(() => {});

export const loadPrefs = () => read<Prefs>(K.prefs, DEFAULT_PREFS);
export const storePrefs = (p: Prefs) => AsyncStorage.setItem(K.prefs, JSON.stringify(p)).catch(() => {});
