// fetch + JSON with a timeout and a limited retry, for the free APIs that are sometimes slow or flaky
// (IEM, api.weather.gov, Open-Meteo). Plain TS, no React Native imports, so it runs under Jest and Node.
//
// Retries only what a retry can fix: timeouts, network errors, 5xx and 429. A 4xx (e.g. NWS "out of
// bounds" outside the US, or an unknown station) fails straight away. Callers can narrow that with
// shouldRetry (Open-Meteo: a 429 is a quota refusal, and retrying it only burns more quota).
//
// Every native request carries SkyCast's identifying User-Agent (userAgent.ts); browsers send their own.
import { withUserAgent } from './userAgent';

export class HttpError extends Error {
  status: number;
  reason?: string; // the API's own explanation when the error body is JSON with a `reason` (Open-Meteo)
  constructor(status: number, url: string, reason?: string) {
    super(`${status} ${url}`);
    this.name = 'HttpError';
    this.status = status;
    if (reason) this.reason = reason;
  }
}
export class TimeoutError extends Error {
  constructor(url: string, ms: number) {
    super(`timed out after ${ms}ms: ${url}`);
    this.name = 'TimeoutError';
  }
}

// The slice of fetch we use (easy to stub in tests).
export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export type FetchJsonOpts = {
  headers?: Record<string, string>;
  timeoutMs?: number; // per attempt
  retries?: number; // extra attempts after the first
  backoffMs?: number; // wait before retry n: backoffMs * 2^(n-1)
  deadline?: number; // epoch ms; no attempt starts (and none runs) past this
  shouldRetry?: (e: unknown) => boolean; // default isRetryable
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
};

const realSleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

export function isRetryable(e: unknown): boolean {
  if (e instanceof TimeoutError) return true;
  if (e instanceof HttpError) return e.status >= 500 || e.status === 429;
  // fetch rejects with TypeError on network failure ("Network request failed"); aborts are timeouts
  return e instanceof TypeError || (e as any)?.name === 'AbortError';
}

// Rejects with TimeoutError if `p` hasn't settled within ms (for promises we don't own, e.g. nwsPoint).
export function withTimeout<T>(p: Promise<T>, ms: number, what = 'request', onTimeout?: () => void): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timer = new Promise<never>((_, rej) => {
    t = setTimeout(() => {
      onTimeout?.();
      rej(new TimeoutError(what, ms));
    }, ms);
    // Node only (RN/web timers are plain numbers): a pending timeout alone shouldn't keep a script or test
    // worker alive; the request it guards does that while it's still running
    (t as { unref?: () => void } | undefined)?.unref?.();
  });
  return Promise.race([p, timer]).finally(() => clearTimeout(t));
}

// Best effort: the `reason` from a JSON error body (Open-Meteo answers {"error":true,"reason":"..."}).
async function errorReason(r: { json?: () => Promise<any> }): Promise<string | undefined> {
  try {
    const b = typeof r.json === 'function' ? await r.json() : null;
    return typeof b?.reason === 'string' && b.reason ? b.reason : undefined;
  } catch {
    return undefined;
  }
}

async function once(url: string, headers: Record<string, string> | undefined, ms: number, fetchImpl: FetchLike) {
  const ctl = typeof AbortController === 'undefined' ? null : new AbortController();
  // race as well as abort: some fetch implementations (and test doubles) ignore the signal
  const run = (async () => {
    const r = await fetchImpl(url, { headers, signal: ctl?.signal });
    if (!r.ok) throw new HttpError(r.status, url, await errorReason(r));
    return r.json();
  })();
  run.catch(() => {}); // a late rejection after the timeout won is not an unhandled rejection
  return withTimeout(run, ms, url, () => ctl?.abort());
}

export async function fetchJson(url: string, opts: FetchJsonOpts = {}): Promise<any> {
  const { timeoutMs = 8000, retries = 1, backoffMs = 600, deadline, shouldRetry = isRetryable } = opts;
  const headers = withUserAgent(opts.headers);
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init)); // global looked up per call
  const sleep = opts.sleep ?? realSleep;
  let last: unknown = new TimeoutError(url, 0);
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(backoffMs * 2 ** (attempt - 1));
    const left = deadline == null ? timeoutMs : Math.min(timeoutMs, deadline - Date.now());
    if (left <= 0) break;
    try {
      return await once(url, headers, left, fetchImpl);
    } catch (e) {
      last = e;
      if (!shouldRetry(e)) throw e;
    }
  }
  throw last;
}
