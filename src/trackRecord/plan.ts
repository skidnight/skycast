// Which Open-Meteo extras this build may call. Open-Meteo's commercial "API Standard" plan covers the
// Forecast API (including past_days) and geocoding, but NOT the Previous Model Runs API; that needs
// "API Professional" or higher. The free (keyless, non-commercial) hosts include it.
//
// The track record is built on-device from forecast snapshots, so it works on Standard. Previous Runs is
// only an optional backfill (instant 30-day history, model weighting from day one):
//   EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS unset  -> allowed only without a key (free hosts: dev / non-commercial)
//   EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS=1      -> allowed (with a key: the plan includes Previous Runs)
//   EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS=0      -> never (on-device only; use this to test the Standard path)
// Both env vars are inlined at build time (Expo EXPO_PUBLIC_*), so they must be read literally.
const KEY = process.env.EXPO_PUBLIC_OPEN_METEO_API_KEY;
const FLAG = process.env.EXPO_PUBLIC_OPEN_METEO_PREVIOUS_RUNS;

export function previousRunsAllowed(key: string | undefined = KEY, flag: string | undefined = FLAG): boolean {
  const f = (flag ?? '').trim().toLowerCase();
  if (['0', 'false', 'no', 'off'].includes(f)) return false;
  if (['1', 'true', 'yes', 'on'].includes(f)) return true;
  return !key;
}
