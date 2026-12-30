// Open-Meteo refusal handling: which failures start a cooldown, how long it lasts, that it's persisted and
// respected without touching the network, and that transient failures (timeouts, network errors) don't.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { HttpError, TimeoutError } from '../http';
import {
  activeCooldown,
  COOLDOWN_KEY,
  cooldownFor,
  fallbackNotice,
  MINUTELY_COOLDOWN_MS,
  nextUtcDay,
  openMeteoJson,
  openMeteoStatus,
  OpenMeteoUnavailable,
  startCooldown,
} from '../openMeteoGate';

const NOW = Date.parse('2026-12-30T22:15:00Z'); // 5:15 PM in Indianapolis
const NEXT_UTC_DAY = Date.parse('2026-12-31T00:00:00Z');
const HOUR = 3600e3;
const reply = (status: number, body: any = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const DAILY = { error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' };
const URL = 'https://api.open-meteo.com/v1/forecast?latitude=1&longitude=2';

let now = NOW;
beforeEach(async () => {
  now = NOW;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await AsyncStorage.clear();
});
afterEach(() => jest.restoreAllMocks());

describe('cooldownFor (pure)', () => {
  it('429 daily limit: until the next UTC day', () => {
    const c = cooldownFor(new HttpError(429, URL, DAILY.reason), NOW)!;
    expect(c.kind).toBe('daily-limit');
    expect(c.until).toBe(NEXT_UTC_DAY);
    // just after midnight UTC it's a whole day away, not a few seconds
    expect(cooldownFor(new HttpError(429, URL, DAILY.reason), NEXT_UTC_DAY + 1000)!.until).toBe(NEXT_UTC_DAY + 864e5);
    expect(nextUtcDay(Date.parse('2026-12-31T23:59:59Z'))).toBe(Date.parse('2027-01-01T00:00:00Z'));
  });

  it('other 429s are sized to the limit, about an hour by default', () => {
    const at = (reason?: string) => cooldownFor(new HttpError(429, URL, reason), NOW)!;
    expect(at('Hourly API request limit exceeded. Please try again in the next hour.')).toMatchObject({ kind: 'hourly-limit', until: NOW + HOUR });
    expect(at('Minutely API request limit exceeded. Please try again in one minute.')).toMatchObject({ kind: 'minutely-limit', until: NOW + MINUTELY_COOLDOWN_MS });
    expect(at('Monthly API request limit exceeded.')).toMatchObject({ kind: 'monthly-limit', until: Date.parse('2027-01-01T00:00:00Z') });
    expect(at(undefined)).toMatchObject({ kind: 'rate-limit', until: NOW + HOUR, status: 429 });
  });

  it('403 (blocked) and 401 start an hour-long cooldown', () => {
    expect(cooldownFor(new HttpError(403, URL), NOW)).toMatchObject({ kind: 'blocked', until: NOW + HOUR, status: 403 });
    expect(cooldownFor(new HttpError(401, URL, 'Invalid API key'), NOW)).toMatchObject({ kind: 'blocked', until: NOW + HOUR });
    expect(cooldownFor(new HttpError(400, URL, 'This application has been blocked'), NOW)).toMatchObject({ kind: 'refused', until: NOW + HOUR });
  });

  it('timeouts, network errors, 5xx and ordinary 4xx answers start no cooldown', () => {
    expect(cooldownFor(new TimeoutError(URL, 10000), NOW)).toBeNull();
    expect(cooldownFor(new TypeError('Network request failed'), NOW)).toBeNull();
    expect(cooldownFor(Object.assign(new Error('aborted'), { name: 'AbortError' }), NOW)).toBeNull();
    expect(cooldownFor(new HttpError(503, URL), NOW)).toBeNull();
    expect(cooldownFor(new HttpError(400, URL, 'Parameter forecast_days must be between 0 and 16'), NOW)).toBeNull();
    expect(cooldownFor(new HttpError(400, URL, 'not in your plan'), NOW)).toBeNull();
  });
});

describe('openMeteoJson', () => {
  it('429 daily limit: not retried, persisted until the next UTC day, then skipped without a request', async () => {
    const f = jest.fn(async () => reply(429, DAILY));
    const e = await openMeteoJson(URL, { fetchImpl: f, sleep: async () => {} }).catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.reason).toBe(DAILY.reason);
    expect(f).toHaveBeenCalledTimes(1); // retrying a quota answer only burns quota
    expect(JSON.parse((await AsyncStorage.getItem(COOLDOWN_KEY))!)).toMatchObject({ kind: 'daily-limit', until: NEXT_UTC_DAY, status: 429 });

    // later the same (UTC) day, any Open-Meteo host: no network at all
    now = NOW + 90 * 60e3;
    const ok = jest.fn(async () => reply(200, { fine: true }));
    const again = await openMeteoJson('https://geocoding-api.open-meteo.com/v1/search?name=Paris', { fetchImpl: ok }).catch((x) => x);
    expect(again).toBeInstanceOf(OpenMeteoUnavailable);
    expect(again.cooldown.until).toBe(NEXT_UTC_DAY);
    expect(ok).not.toHaveBeenCalled();

    // the next UTC day it tries again, and the expired entry is cleared
    now = NEXT_UTC_DAY + 1;
    await expect(openMeteoJson(URL, { fetchImpl: ok })).resolves.toEqual({ fine: true });
    expect(ok).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(COOLDOWN_KEY)).toBeNull();
  });

  it('403: an hour-long cooldown', async () => {
    await openMeteoJson(URL, { fetchImpl: async () => reply(403, { error: true, reason: 'Access denied' }) }).catch(() => {});
    expect(await activeCooldown()).toMatchObject({ kind: 'blocked', until: NOW + HOUR, status: 403 });
    now = NOW + HOUR - 1;
    expect(await activeCooldown()).not.toBeNull();
    now = NOW + HOUR;
    expect(await activeCooldown()).toBeNull();
  });

  it('a timeout is retried once and starts no cooldown', async () => {
    const hang = jest.fn(() => new Promise<never>(() => {}));
    const e = await openMeteoJson(URL, { fetchImpl: hang, timeoutMs: 20, sleep: async () => {} }).catch((x) => x);
    expect(e).toBeInstanceOf(TimeoutError);
    expect(hang).toHaveBeenCalledTimes(2);
    expect(await activeCooldown()).toBeNull();
    expect(await AsyncStorage.getItem(COOLDOWN_KEY)).toBeNull();
  });

  it('network errors and 5xx start no cooldown either', async () => {
    await openMeteoJson(URL, { fetchImpl: async () => Promise.reject(new TypeError('Network request failed')), sleep: async () => {} }).catch(() => {});
    await openMeteoJson(URL, { fetchImpl: async () => reply(502), sleep: async () => {} }).catch(() => {});
    expect(await activeCooldown()).toBeNull();
  });

  it('the optional Previous Runs backfill pauses Open-Meteo only for a quota answer', async () => {
    const prev = 'https://previous-runs-api.open-meteo.com/v1/forecast?latitude=1';
    await openMeteoJson(prev, { fetchImpl: async () => reply(400, { error: true, reason: 'not in your plan' }) }).catch(() => {});
    await openMeteoJson(prev, { fetchImpl: async () => reply(403, {}) }).catch(() => {});
    expect(await activeCooldown()).toBeNull();
    await openMeteoJson(prev, { fetchImpl: async () => reply(429, DAILY) }).catch(() => {});
    expect(await activeCooldown()).toMatchObject({ kind: 'daily-limit' });
  });

  it('keeps the longer of two cooldowns and ignores an implausible stored one', async () => {
    await startCooldown({ until: NEXT_UTC_DAY, kind: 'daily-limit', status: 429, reason: null, at: NOW });
    const kept = await startCooldown({ until: NOW + 5 * 60e3, kind: 'minutely-limit', status: 429, reason: null, at: NOW });
    expect(kept.until).toBe(NEXT_UTC_DAY);
    await AsyncStorage.setItem(COOLDOWN_KEY, JSON.stringify({ until: NOW + 400 * 864e5, kind: 'blocked', status: 403, reason: null, at: NOW }));
    expect(await activeCooldown()).toBeNull();
  });
});

describe('notice + status', () => {
  it('classifies the forecast failure', () => {
    const c = { until: NEXT_UTC_DAY, kind: 'daily-limit' as const, status: 429, reason: null, at: NOW };
    expect(openMeteoStatus(new OpenMeteoUnavailable(c), c)).toEqual({ ok: false, kind: 'cooldown', until: NEXT_UTC_DAY });
    expect(openMeteoStatus(new HttpError(429, URL), c)).toEqual({ ok: false, kind: 'refused', until: NEXT_UTC_DAY });
    expect(openMeteoStatus(new TimeoutError(URL, 1), null)).toEqual({ ok: false, kind: 'failed', until: null });
  });

  it('says plainly what the forecast is built from', () => {
    expect(fallbackNotice({ ok: true }, ['NWS'])).toBeNull();
    expect(fallbackNotice({ ok: false, kind: 'failed', until: null }, ['NWS', 'MET Norway'], NOW)).toBe(
      'Model forecasts (Open-Meteo) unavailable right now — showing NWS and MET Norway.',
    );
    expect(fallbackNotice({ ok: false, kind: 'failed', until: null }, ['MET Norway'], NOW)).toBe('Model forecasts (Open-Meteo) unavailable right now — showing MET Norway.');
    const withRetry = fallbackNotice({ ok: false, kind: 'refused', until: NEXT_UTC_DAY }, ['NWS', 'MET Norway', 'Pirate Weather'], NOW)!;
    expect(withRetry).toMatch(/^Model forecasts \(Open-Meteo\) unavailable right now — showing NWS, MET Norway and Pirate Weather\. SkyCast will try them again after .+\.$/);
  });
});
