// Verification: score each model's recent forecasts against what actually happened,
// then use those scores to weight the consensus.
//
// Forecasts: Open-Meteo Previous Runs API gives, for every past hour, what each model
// predicted ~24h earlier (temperature_2m_previous_day1). It isn't in Open-Meteo's commercial
// Standard plan, so it's only used when trackRecord/plan.ts allows it; otherwise (or if it fails)
// the models' 1-day-ahead hourly temps the app saved on this device are scored instead
// (trackRecord/snapshots.ts), which needs DEVICE_MIN_HOURS of history first.
// Truth: in the US, hourly observations from the nearest NWS station. Elsewhere we fall
// back to the models' own analyses (hour-0 values) averaged together, which is a weaker
// reference and is labelled as such in the UI.
import { openMeteoJson } from './openMeteoGate';
import { getJson, MODELS, nwsPoint, NWS_H, openMeteoUrl, type Place, type Units } from './sources';
import { previousRunsAllowed } from './trackRecord/plan';
import { loadTrackFor } from './trackRecord/snapshots';
import { fetchRecentAnalysis, snapshotsAsVerificationRuns } from './trackRecord/trackRecord';

export type ModelScore = { id: string; name: string; mae: number; bias: number; n: number };
export type Verification = {
  days: number;
  truth: string; // human label for the reference
  scores: ModelScore[]; // best first
  weights: Record<string, number>; // source id -> weight (mean of scored models = 1)
};

const DAYS = 7;
const DEVICE_MIN_HOURS = 72; // on-device: at least ~3 days of saved forecasts per model before weighting
const hourKey = (iso: string) => iso.slice(0, 13); // "YYYY-MM-DDTHH" (UTC)

async function stationObs(p: Place, u: Units): Promise<{ label: string; byHour: Map<string, number> } | null> {
  try {
    const pt = await nwsPoint(p);
    const st = await getJson(pt.properties.observationStations, NWS_H);
    const station = st.features?.[0]?.properties;
    if (!station) return null;
    const start = new Date(Date.now() - DAYS * 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
    const obs = await getJson(
      `https://api.weather.gov/stations/${station.stationIdentifier}/observations?start=${start}&limit=500`,
      NWS_H,
    );
    // several obs per hour; keep the one closest to the top of the hour
    const best = new Map<string, { off: number; t: number }>();
    for (const f of obs.features as any[]) {
      const c = f.properties.temperature?.value;
      if (c == null) continue;
      const d = new Date(f.properties.timestamp);
      // snap to nearest hour
      const snapped = new Date(Math.round(d.getTime() / 36e5) * 36e5);
      const off = Math.abs(d.getTime() - snapped.getTime());
      const k = hourKey(snapped.toISOString());
      const t = u.temp === 'F' ? (c * 9) / 5 + 32 : c;
      if (!best.has(k) || off < best.get(k)!.off) best.set(k, { off, t });
    }
    if (best.size < 24) return null;
    return {
      label: `${station.name ?? station.stationIdentifier} (${station.stationIdentifier}) observations`,
      byHour: new Map([...best].map(([k, v]) => [k, v.t])),
    };
  } catch {
    return null;
  }
}

async function fetchPreviousDay1(p: Place, u: Units): Promise<any | null> {
  const q = new URLSearchParams({
    latitude: String(p.lat),
    longitude: String(p.lon),
    hourly: 'temperature_2m,temperature_2m_previous_day1',
    models: MODELS.map((m) => m.id).join(','),
    past_days: String(DAYS),
    forecast_days: '1',
    timezone: 'GMT',
    temperature_unit: u.temp === 'F' ? 'fahrenheit' : 'celsius',
  });
  try {
    return await openMeteoJson(openMeteoUrl(`https://previous-runs-api.open-meteo.com/v1/forecast?${q}`));
  } catch {
    return null; // not in the plan, refused/paused (openMeteoGate.ts) or down: use the device's snapshots
  }
}

export async function fetchVerification(p: Place, u: Units, opts: { backfill?: boolean } = {}): Promise<Verification | null> {
  let d: any = null;
  let days = DAYS;
  let minHours = 24;
  let obs: Awaited<ReturnType<typeof stationObs>> | undefined;
  if (opts.backfill ?? previousRunsAllowed()) d = await fetchPreviousDay1(p, u);
  if (!d) {
    const track = await loadTrackFor(p);
    if (!track) return null;
    obs = await stationObs(p, u);
    const analysis = obs ? null : await fetchRecentAnalysis(p, u, DAYS, { hourly: 'temperature_2m', timezone: 'GMT' });
    const dev = snapshotsAsVerificationRuns(track, analysis, u, Date.now(), DAYS);
    if (!dev) return null;
    d = dev;
    days = dev.days;
    minHours = DEVICE_MIN_HOURS;
  }
  const times: string[] = d.hourly.time;
  const now = Date.now();
  if (obs === undefined) obs = await stationObs(p, u);

  // fallback truth: mean of model analyses at each hour
  let truth: Map<string, number>;
  let label: string;
  if (obs) {
    truth = obs.byHour;
    label = obs.label;
  } else {
    truth = new Map();
    times.forEach((t, i) => {
      const vals = MODELS.map((m) => d.hourly[`temperature_2m_${m.id}`]?.[i]).filter((x: any) => typeof x === 'number');
      if (vals.length) truth.set(hourKey(t), vals.reduce((a: number, b: number) => a + b, 0) / vals.length);
    });
    label = 'blended model analysis (no station obs here)';
  }

  const scores: ModelScore[] = [];
  for (const m of MODELS) {
    const fc: (number | null)[] = d.hourly[`temperature_2m_previous_day1_${m.id}`] ?? [];
    let abs = 0, sum = 0, n = 0;
    times.forEach((t, i) => {
      if (new Date(t + ':00Z').getTime() > now) return;
      const f = fc[i];
      const o = truth.get(hourKey(t));
      if (f == null || o == null) return;
      abs += Math.abs(f - o);
      sum += f - o;
      n++;
    });
    if (n >= minHours) scores.push({ id: m.id, name: m.name, mae: abs / n, bias: sum / n, n });
  }
  if (scores.length < 2) return null;
  scores.sort((a, b) => a.mae - b.mae);

  // inverse-error weights, normalised so the average scored model = 1.
  // floor the error so one lucky week can't give a model all the weight.
  const floor = u.temp === 'F' ? 1 : 0.5;
  const raw = scores.map((s) => 1 / Math.max(s.mae, floor));
  const avg = raw.reduce((a, b) => a + b, 0) / raw.length;
  const weights: Record<string, number> = {};
  scores.forEach((s, i) => (weights[s.id] = raw[i] / avg));
  return { days, truth: label, scores, weights };
}
