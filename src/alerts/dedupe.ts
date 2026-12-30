// Which NWS alerts we've already notified about (or shown in the app): alert id -> keep-until (ms).
// Pure helpers; persistence lives in store.ts.
import { alertEndMs, type NwsAlert } from './nws';

export type NotifiedMap = Record<string, number>;
const KEEP_AFTER_END_MS = 12 * 3600e3;
const KEEP_NO_END_MS = 3 * 864e5;

export function pruneNotified(m: NotifiedMap, now = Date.now()): NotifiedMap {
  const out: NotifiedMap = {};
  for (const [id, until] of Object.entries(m)) if (until > now) out[id] = until;
  return out;
}

// An NWS update/extension gets a new id but references the earlier message: treat it as seen.
export const alreadyNotified = (m: NotifiedMap, a: NwsAlert) => !!m[a.id] || a.refs.some((r) => !!m[r]);

export function withNotified(m: NotifiedMap, alerts: NwsAlert[], now = Date.now()): NotifiedMap {
  const out = { ...m };
  for (const a of alerts) {
    const end = alertEndMs(a);
    out[a.id] = Math.max(out[a.id] ?? 0, end != null ? end + KEEP_AFTER_END_MS : now + KEEP_NO_END_MS);
  }
  return out;
}
