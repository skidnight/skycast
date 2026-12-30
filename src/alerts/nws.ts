// NWS active alerts (watches, warnings, advisories) for a point, from api.weather.gov.
// Free and keyless, US only: outside the US the API answers 400 "out of bounds", and on any
// error we return [] so callers simply show nothing. No React Native imports here so the
// parser can be exercised from Node (npx tsx).
import { getJson, NWS_H, type Place } from '../sources';

export type Severity = 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';

export type NwsAlert = {
  id: string; // urn:oid:... (changes when NWS issues an update)
  refs: string[]; // ids of earlier messages this one updates/extends
  event: string; // "Tornado Warning"
  severity: Severity;
  urgency: string;
  certainty: string;
  messageType: string; // Alert | Update | Cancel
  headline: string;
  areas: string; // "Marion, IN; Hamilton, IN"
  effective: string | null; // ISO
  onset: string | null;
  expires: string | null; // when this message expires
  ends: string | null; // when the hazard is expected to end (can be later than expires)
  description: string;
  instruction: string | null;
  sender: string; // "NWS Indianapolis IN"
  placeKey: string; // which place these were fetched for (lat,lon to 3 dp)
};

export const SEVERITY_RANK: Record<string, number> = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };
export const SEVERITY_COLOR: Record<string, string> = {
  Extreme: '#a21caf',
  Severe: '#dc2626',
  Moderate: '#ea580c',
  Minor: '#ca8a04',
  Unknown: '#64748b',
};
export const isSevere = (a: NwsAlert) => a.severity === 'Extreme' || a.severity === 'Severe';

// Same key format as storage.placeKey (kept local so this file has no AsyncStorage import).
export const alertPlaceKey = (p: Pick<Place, 'lat' | 'lon'>) => `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const SEVERITIES = new Set(['Extreme', 'Severe', 'Moderate', 'Minor']);

// When the alert stops being relevant: the later of "ends" and "expires".
export function alertEndMs(a: Pick<NwsAlert, 'ends' | 'expires'>): number | null {
  const ts = [a.ends, a.expires].map((x) => (x ? Date.parse(x) : NaN)).filter((x) => !isNaN(x));
  return ts.length ? Math.max(...ts) : null;
}

// Pure: GeoJSON FeatureCollection -> sorted, de-cancelled, unexpired alerts.
export function parseNwsAlerts(d: any, placeKey: string, now = Date.now()): NwsAlert[] {
  const feats: any[] = Array.isArray(d?.features) ? d.features : [];
  const out: NwsAlert[] = [];
  for (const f of feats) {
    const p = f?.properties ?? {};
    const id = str(p.id) ?? str(f?.id);
    const event = str(p.event);
    if (!id || !event) continue;
    if (p.status && p.status !== 'Actual') continue; // drop Test / Exercise / System messages
    if (p.messageType === 'Cancel') continue;
    const a: NwsAlert = {
      id,
      refs: Array.isArray(p.references) ? p.references.map((r: any) => str(r?.identifier)).filter((x: string | null): x is string => !!x) : [],
      event,
      severity: (SEVERITIES.has(p.severity) ? p.severity : 'Unknown') as Severity,
      urgency: str(p.urgency) ?? 'Unknown',
      certainty: str(p.certainty) ?? 'Unknown',
      messageType: str(p.messageType) ?? 'Alert',
      headline: str(p.headline) ?? event,
      areas: str(p.areaDesc) ?? '',
      effective: str(p.effective),
      onset: str(p.onset),
      expires: str(p.expires),
      ends: str(p.ends),
      description: str(p.description) ?? '',
      instruction: str(p.instruction),
      sender: str(p.senderName) ?? 'National Weather Service',
      placeKey,
    };
    const end = alertEndMs(a);
    if (end != null && end < now) continue;
    out.push(a);
  }
  // most severe first, then soonest to start
  const start = (a: NwsAlert) => {
    const v = Date.parse(a.onset ?? a.effective ?? '');
    return isNaN(v) ? 0 : v;
  };
  return out.sort((x, y) => (SEVERITY_RANK[x.severity] ?? 9) - (SEVERITY_RANK[y.severity] ?? 9) || start(x) - start(y));
}

// Abort slow requests so the background task stays quick.
async function getJsonWithTimeout(url: string, headers: Record<string, string>, ms: number) {
  if (typeof AbortController === 'undefined') return getJson(url, headers);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export async function fetchNwsAlerts(p: Place, opts: { timeoutMs?: number } = {}): Promise<NwsAlert[]> {
  try {
    const url = `https://api.weather.gov/alerts/active?status=actual&point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
    const d = await getJsonWithTimeout(url, NWS_H, opts.timeoutMs ?? 15000);
    return parseNwsAlerts(d, alertPlaceKey(p));
  } catch {
    return []; // outside the US (400 out of bounds), offline, or NWS down: show nothing
  }
}
