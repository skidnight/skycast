// Open-Meteo availability: every Open-Meteo request (forecast, geocoding, past_days analysis, Previous Runs)
// goes through openMeteoJson() so that a refusal backs us off instead of hammering the API.
//
// Open-Meteo's free tier applies its limits per IP and per application (roughly < 10k calls a day, with
// multi-model requests weighing more) and may block an app without notice. When it refuses:
//   - 429 with a "Daily API request limit exceeded" reason -> no Open-Meteo calls until the next UTC day
//   - other 429s (minutely/hourly/monthly limits), 403/401, or a 4xx whose reason says blocked/denied/key
//     -> a cooldown sized to the limit (about an hour by default)
// The cooldown is persisted on the device (AsyncStorage), so the app, its background task and a relaunch
// all respect it; the first call after it ends tries again. Timeouts, network errors and 5xx are
// transient: no cooldown (the caller just falls back for this load).
//
// The app keeps working meanwhile: fetchForecast (sources.ts) builds the forecast from NWS, MET Norway
// and any keyed sources, and the screen says so (fallbackNotice).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchJson, HttpError, isRetryable, type FetchJsonOpts } from './http';

export type CooldownKind = 'daily-limit' | 'hourly-limit' | 'minutely-limit' | 'monthly-limit' | 'rate-limit' | 'blocked' | 'refused';
export type Cooldown = { until: number; kind: CooldownKind; status: number; reason: string | null; at: number };

export const COOLDOWN_KEY = 'skycast.openmeteo.cooldown.v1';
const HOUR = 3600e3;
export const MINUTELY_COOLDOWN_MS = 5 * 60e3;
export const DEFAULT_COOLDOWN_MS = HOUR;
const MAX_COOLDOWN_MS = 32 * 864e5; // longest real cooldown is a month; anything longer is a clock jump

export const nextUtcDay = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
const nextUtcMonth = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

// Pure: the cooldown a failed Open-Meteo request calls for, or null when the failure is transient
// (timeout, network error, 5xx) or a 4xx that isn't a refusal (e.g. "not in your plan" for one endpoint).
export function cooldownFor(e: unknown, now = Date.now()): Cooldown | null {
  if (!(e instanceof HttpError)) return null;
  const reason = e.reason ?? null;
  const r = (reason ?? '').toLowerCase();
  const mk = (kind: CooldownKind, until: number): Cooldown => ({ until, kind, status: e.status, reason, at: now });
  if (e.status === 429 || /limit exceeded/.test(r)) {
    if (/daily|tomorrow/.test(r)) return mk('daily-limit', nextUtcDay(now));
    if (/monthly|next month/.test(r)) return mk('monthly-limit', nextUtcMonth(now));
    if (/hourly|next hour/.test(r)) return mk('hourly-limit', now + HOUR);
    if (/minutely|one minute/.test(r)) return mk('minutely-limit', now + MINUTELY_COOLDOWN_MS);
    return mk('rate-limit', now + DEFAULT_COOLDOWN_MS);
  }
  if (e.status === 403 || e.status === 401) return mk('blocked', now + DEFAULT_COOLDOWN_MS);
  if (e.status >= 400 && e.status < 500 && /block|denied|forbidden|exceeded|api ?key/.test(r)) return mk('refused', now + DEFAULT_COOLDOWN_MS);
  return null;
}

// Thrown instead of calling Open-Meteo while a cooldown is in force.
export class OpenMeteoUnavailable extends Error {
  cooldown: Cooldown;
  constructor(c: Cooldown) {
    super(`Open-Meteo paused until ${new Date(c.until).toISOString()} (${c.kind})`);
    this.name = 'OpenMeteoUnavailable';
    this.cooldown = c;
  }
}

// Open-Meteo said no (or we're not asking it right now), as opposed to a network hiccup.
export const isRefusal = (e: unknown) => e instanceof OpenMeteoUnavailable || (e instanceof HttpError && e.status >= 400 && e.status < 500);

// The cooldown in force at `now`, or null. Expired (or implausible) entries are cleared.
export async function activeCooldown(now = Date.now()): Promise<Cooldown | null> {
  try {
    const raw = await AsyncStorage.getItem(COOLDOWN_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cooldown;
    if (typeof c?.until === 'number' && c.until > now && c.until - now <= MAX_COOLDOWN_MS) return c;
    await AsyncStorage.removeItem(COOLDOWN_KEY);
  } catch {}
  return null;
}

// Store a cooldown unless a longer one is already in force. Returns the one now in force.
export async function startCooldown(c: Cooldown): Promise<Cooldown> {
  const cur = await activeCooldown(c.at);
  if (cur && cur.until >= c.until) return cur;
  await AsyncStorage.setItem(COOLDOWN_KEY, JSON.stringify(c)).catch(() => {});
  return c;
}

export const clearCooldown = () => AsyncStorage.removeItem(COOLDOWN_KEY).catch(() => {});

// What a failed request means for later calls: the cooldown now in force, or null (transient, nothing stored).
// The optional Previous Runs backfill can be refused on its own (it isn't in every paid plan), so from that
// host only a quota answer (429) pauses Open-Meteo as a whole.
export async function noteOpenMeteoFailure(e: unknown, now = Date.now(), url = ''): Promise<Cooldown | null> {
  const c = cooldownFor(e, now);
  if (!c || (url.includes('previous-runs-api') && c.status !== 429)) return null;
  return startCooldown(c);
}

// A 429 is a quota answer: retrying it straight away only spends more quota.
const retryTransientOnly = (e: unknown) => isRetryable(e) && !(e instanceof HttpError && e.status === 429);

// GET + JSON for every Open-Meteo URL (already passed through openMeteoUrl()). Throws OpenMeteoUnavailable
// without touching the network during a cooldown; a refusal starts one. Shared User-Agent via http.ts.
export async function openMeteoJson(url: string, opts: Omit<FetchJsonOpts, 'shouldRetry'> = {}): Promise<any> {
  const c = await activeCooldown();
  if (c) throw new OpenMeteoUnavailable(c);
  try {
    return await fetchJson(url, { timeoutMs: 10000, retries: 1, ...opts, shouldRetry: retryTransientOnly });
  } catch (e) {
    await noteOpenMeteoFailure(e, Date.now(), url);
    throw e;
  }
}

// ---- what the forecast screen says when the models are missing ----
export type OpenMeteoStatus = { ok: true } | { ok: false; kind: 'cooldown' | 'refused' | 'failed'; until: number | null };

// Pure: status for a failed forecast fetch. `cooldown` = whatever is in force after the failure.
export function openMeteoStatus(e: unknown, cooldown: Cooldown | null): OpenMeteoStatus {
  if (e instanceof OpenMeteoUnavailable) return { ok: false, kind: 'cooldown', until: e.cooldown.until };
  if (isRefusal(e)) return { ok: false, kind: 'refused', until: cooldown?.until ?? null };
  return { ok: false, kind: 'failed', until: null };
}

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const sameLocalDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

// Pure: the one-line notice, e.g. "Model forecasts (Open-Meteo) unavailable right now — showing NWS and
// MET Norway." `shown` = names of the sources the forecast was built from. Null when the models are fine.
export function fallbackNotice(status: OpenMeteoStatus, shown: string[], now = Date.now()): string | null {
  if (status.ok) return null;
  let s = `Model forecasts (Open-Meteo) unavailable right now — ${shown.length ? `showing ${joinAnd(shown)}` : 'no other source answered for this place'}.`;
  if (status.until && status.until > now) {
    const opts: Intl.DateTimeFormatOptions = sameLocalDay(status.until, now) ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' };
    s += ` SkyCast will try them again after ${new Date(status.until).toLocaleString(undefined, opts)}.`;
  }
  return s;
}

// ---- the place's UTC offset, remembered from Open-Meteo for when it's unavailable ----
// MET Norway (and Tomorrow.io) answer in UTC; their days/hours are bucketed with the place's offset,
// which normally comes from Open-Meteo's utc_offset_seconds.
const OFFSETS_KEY = 'skycast.openmeteo.utcoffset.v1';
const MAX_OFFSETS = 40;
const offKey = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;
type Offsets = Record<string, { off: number; at: number }>;

async function readOffsets(): Promise<Offsets> {
  try {
    const raw = await AsyncStorage.getItem(OFFSETS_KEY);
    return raw ? (JSON.parse(raw) as Offsets) : {};
  } catch {
    return {};
  }
}

export async function rememberUtcOffset(lat: number, lon: number, off: number, now = Date.now()): Promise<void> {
  const all = await readOffsets();
  const k = offKey(lat, lon);
  if (all[k]?.off === off && now - all[k].at < 864e5) return; // nothing new: skip the write
  all[k] = { off, at: now };
  const keep = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_OFFSETS);
  await AsyncStorage.setItem(OFFSETS_KEY, JSON.stringify(Object.fromEntries(keep))).catch(() => {});
}

export async function knownUtcOffset(lat: number, lon: number): Promise<number | null> {
  const hit = (await readOffsets())[offKey(lat, lon)];
  return typeof hit?.off === 'number' ? hit.off : null;
}
