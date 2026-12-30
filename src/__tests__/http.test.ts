import { fetchJson, HttpError, isRetryable, TimeoutError, withTimeout } from '../http';
import { USER_AGENT } from '../userAgent';

type R = { ok: boolean; status: number; json: () => Promise<any> };
const ok = (body: any): R => ({ ok: true, status: 200, json: async () => body });
const status = (s: number): R => ({ ok: false, status: s, json: async () => ({}) });
const hang = () => new Promise<R>(() => {});
const noSleep = jest.fn(async (_ms: number) => {});

beforeEach(() => noSleep.mockClear());

describe('fetchJson', () => {
  it('returns the JSON body and passes headers through (plus the identifying User-Agent on native)', async () => {
    const f = jest.fn(async (_u: string, _i?: any) => ok({ a: 1 }));
    await expect(fetchJson('https://x/a', { headers: { Accept: 'application/geo+json' }, fetchImpl: f })).resolves.toEqual({ a: 1 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1].headers).toEqual({ Accept: 'application/geo+json', 'User-Agent': USER_AGENT });
  });

  it('times out a request that never answers, retries once, then gives up with TimeoutError', async () => {
    const f = jest.fn(hang);
    const t0 = Date.now();
    await expect(fetchJson('https://slow/', { timeoutMs: 40, retries: 1, fetchImpl: f, sleep: noSleep })).rejects.toBeInstanceOf(TimeoutError);
    expect(f).toHaveBeenCalledTimes(2);
    expect(Date.now() - t0).toBeLessThan(1000); // bounded: ~2 x 40ms, not the platform's 60s default
  });

  it('aborts the timed-out attempt', async () => {
    let signal: AbortSignal | undefined;
    const f = jest.fn((_u: string, i?: any) => {
      signal = i?.signal;
      return hang();
    });
    await expect(fetchJson('https://slow/', { timeoutMs: 20, retries: 0, fetchImpl: f })).rejects.toBeInstanceOf(TimeoutError);
    expect(signal?.aborted).toBe(true);
  });

  it('retries a 5xx with exponential backoff and returns the later success', async () => {
    const f = jest.fn().mockResolvedValueOnce(status(503)).mockResolvedValueOnce(status(502)).mockResolvedValueOnce(ok('yes'));
    await expect(fetchJson('https://x/', { retries: 2, backoffMs: 100, fetchImpl: f, sleep: noSleep })).resolves.toBe('yes');
    expect(f).toHaveBeenCalledTimes(3);
    expect(noSleep.mock.calls.map((c) => c[0])).toEqual([100, 200]);
  });

  it('retries 429 and network errors', async () => {
    const f = jest.fn().mockResolvedValueOnce(status(429)).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(ok(1));
    await expect(fetchJson('https://x/', { retries: 2, fetchImpl: f, sleep: noSleep })).resolves.toBe(1);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 4xx (e.g. NWS out of bounds)', async () => {
    const f = jest.fn(async () => status(404));
    const e = await fetchJson('https://x/', { retries: 3, fetchImpl: f, sleep: noSleep }).catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.status).toBe(404);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('stops retrying at the deadline', async () => {
    const f = jest.fn(hang);
    await expect(fetchJson('https://slow/', { timeoutMs: 1000, retries: 5, deadline: Date.now() + 50, fetchImpl: f, sleep: noSleep })).rejects.toBeInstanceOf(TimeoutError);
    expect(f).toHaveBeenCalledTimes(1); // the first attempt is cut to the 50ms left; no time for another
  });
});

describe('isRetryable / withTimeout', () => {
  it('classifies errors', () => {
    expect(isRetryable(new TimeoutError('u', 1))).toBe(true);
    expect(isRetryable(new HttpError(500, 'u'))).toBe(true);
    expect(isRetryable(new HttpError(429, 'u'))).toBe(true);
    expect(isRetryable(new HttpError(400, 'u'))).toBe(false);
    expect(isRetryable(new TypeError('Network request failed'))).toBe(true);
    expect(isRetryable(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
    expect(isRetryable(new SyntaxError('bad json'))).toBe(false);
  });
  it('withTimeout rejects a promise that never settles and passes through one that does', async () => {
    await expect(withTimeout(new Promise(() => {}), 20)).rejects.toBeInstanceOf(TimeoutError);
    await expect(withTimeout(Promise.resolve(7), 20)).resolves.toBe(7);
  });
});
