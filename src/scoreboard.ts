// Local accuracy scoreboard: how close was the consensus SkyCast showed to what actually happened?
//
// Forecasts: Open-Meteo Previous Runs API gives, for every past hour, what each model predicted
// 1 and 3 days earlier. We rebuild the hourly consensus from those (same weighted median the app
// uses) and take the daily max/min, so we're grading the blended forecast, not one model.
// Rain call: a model "says wet" if it had >= 0.01 in (0.25 mm) that day; the consensus calls it wet
// when >= 40% of the (weighted) models do, mirroring the app's pop >= 40 rule.
// Truth: in the US, the nearest NWS station's official daily max/min/precip via the Iowa Environmental
// Mesonet daily summaries. Elsewhere, the models' own analyses, labelled "estimated".
//
// Peak correction: highs built from hourly model temps miss the true afternoon peak (and lows miss the
// true overnight minimum) that a station's continuous max/min thermometer records, so raw highs run
// cool and lows run warm. For each place we learn the average miss over the last 21 scored days, per
// lead time, and add it back. The scoreboard applies it walk-forward (each day only uses days before
// it), so the grades are what the corrected forecast would really have scored, not a hindsight fit.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { weightedMedian, type Weights } from './consensus';
import { getJson, MODELS, nwsPoint, openMeteoUrl, type Place, type Units } from './sources';

export type Lead = 1 | 3;
export type DayScore = {
  date: string;
  obsHi: number | null;
  obsLo: number | null;
  obsWet: boolean | null;
  obsPrecip: number | null;
  fc: Record<Lead, { hi: number | null; lo: number | null; wetShare: number | null } | undefined>; // peak-corrected
  fcRaw: Record<Lead, { hi: number | null; lo: number | null; wetShare: number | null } | undefined>; // straight from hourly
  modelHi1: Record<string, number | null>; // each model's own 1-day high, for "consensus vs best model"
};
export type LeadStats = {
  n: number;
  within: number;
  maeHi: number;
  maeLo: number;
  biasHi: number;
  biasLo: number;
  // same numbers before peak correction, so the card can show what it bought us
  withinRaw: number;
  maeHiRaw: number;
  biasHiRaw: number;
  biasLoRaw: number;
};
export type Offsets = { hi: number; lo: number };
// Degrees to add to hourly-built highs/lows at this place. lead1 is used for today and tomorrow, lead3 beyond.
export type Calibration = { lead1: Offsets; lead3: Offsets; days: number };
export type PrecipStats = { hits: number; misses: number; falseAlarms: number; correctDry: number };
export type WindowStats = {
  days: number; // window length requested (10 or 30)
  lead1: LeadStats;
  lead3: LeadStats;
  precip: PrecipStats;
  bestModel: { name: string; maeHi: number } | null; // best single model's 1-day high error
};
export type Scoreboard = {
  place: string;
  truth: string;
  estimated: boolean; // true when no station obs (model-analysis truth)
  tol: number; // "within N degrees" threshold (2F / 1C)
  unit: 'F' | 'C';
  rows: DayScore[]; // oldest first, completed days only
  cal: Calibration | null; // current peak correction (null until CAL_MIN scored days)
  w10: WindowStats;
  w30: WindowStats;
  updated: number;
};

const PAST = 31;
const CAL_DAYS = 21; // learn the peak correction from this many recent days
const CAL_MIN = 7; // ...and only once we have at least this many
const WET_IN = 0.01;
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const fToU = (f: number, u: Units) => (u.temp === 'F' ? f : ((f - 32) * 5) / 9);
const inToU = (x: number, u: Units) => (u.temp === 'F' ? x : x * 25.4);

export type Truth = { label: string; estimated: boolean; byDate: Map<string, { hi: number | null; lo: number | null; precip: number | null }> };

// --- truth: IEM daily summaries for the nearest NWS (ASOS/AWOS) station ---
export async function stationDaily(p: Place, u: Units, dates: string[]): Promise<Truth | null> {
  try {
    const pt = await nwsPoint(p);
    const st = await getJson(pt.properties.observationStations, { Accept: 'application/geo+json' });
    for (const f of (st.features ?? []).slice(0, 3) as any[]) {
      const nwsId: string = f.properties.stationIdentifier;
      const iemId = /^K[A-Z0-9]{3}$/.test(nwsId) ? nwsId.slice(1) : nwsId;
      const meta = await getJson(`https://mesonet.agron.iastate.edu/api/1/station/${iemId}.json`).catch(() => null);
      const net: string | undefined = meta?.data?.find((x: any) => /_(ASOS|AWOS|DCP)$/.test(x.network))?.network;
      if (!net) continue;
      const months = Array.from(new Set(dates.map((d) => d.slice(0, 7))));
      const parts = await Promise.all(
        months.map((m) =>
          getJson(`https://mesonet.agron.iastate.edu/api/1/daily.json?station=${iemId}&network=${net}&year=${+m.slice(0, 4)}&month=${+m.slice(5, 7)}`).catch(() => null),
        ),
      );
      const byDate: Truth['byDate'] = new Map();
      for (const part of parts) {
        for (const r of (part?.data ?? []) as any[]) {
          if (r.max_tmpf == null && r.min_tmpf == null) continue;
          byDate.set(r.date, {
            hi: r.max_tmpf == null ? null : fToU(r.max_tmpf, u),
            lo: r.min_tmpf == null ? null : fToU(r.min_tmpf, u),
            precip: r.precip == null ? null : inToU(r.precip, u),
          });
        }
      }
      if (dates.filter((d) => byDate.has(d)).length >= 7) {
        const name = f.properties.name ?? nwsId;
        return { label: `${name} (${nwsId}) official daily obs`, estimated: false, byDate };
      }
    }
    return null;
  } catch {
    return null; // outside the US, or NWS/IEM down
  }
}

// Pure scoring step, separated from fetching so it can be tested offline.
export function computeScoreboard(prev: any, truthIn: Truth | null, u: Units, weights: Weights, placeName: string, today: string): Scoreboard | null {
  const times: string[] = prev?.hourly?.time ?? [];
  if (!times.length) return null;
  const H = prev.hourly;
  const wet = u.temp === 'F' ? WET_IN : 0.25;
  const tol = u.temp === 'F' ? 2 : 1;
  const w = (id: string) => weights?.[id] ?? 1;

  // group hour indices by local date (timezone=auto), skipping today and anything incomplete
  const byDate = new Map<string, number[]>();
  times.forEach((t, i) => {
    const d = t.slice(0, 10);
    if (d >= today) return;
    byDate.set(d, [...(byDate.get(d) ?? []), i]);
  });
  const dates = [...byDate.keys()].filter((d) => byDate.get(d)!.length >= 23).sort();

  // fallback truth: mean of the models' own analyses (hour-0 values)
  let truth = truthIn;
  if (!truth) {
    const bd: Truth['byDate'] = new Map();
    for (const d of dates) {
      const idx = byDate.get(d)!;
      const his: number[] = [], los: number[] = [], prs: number[] = [];
      for (const m of MODELS) {
        const t = idx.map((i) => H[`temperature_2m_${m.id}`]?.[i]).filter((x: any) => typeof x === 'number');
        const pr = idx.map((i) => H[`precipitation_${m.id}`]?.[i]).filter((x: any) => typeof x === 'number');
        if (t.length >= 20) {
          his.push(Math.max(...t));
          los.push(Math.min(...t));
        }
        if (pr.length >= 20) prs.push(pr.reduce((a: number, b: number) => a + b, 0));
      }
      const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
      bd.set(d, { hi: avg(his), lo: avg(los), precip: avg(prs) });
    }
    truth = { label: 'blended model analysis (estimated, no station obs here)', estimated: true, byDate: bd };
  }

  const rows: DayScore[] = [];
  for (const d of dates) {
    const idx = byDate.get(d)!;
    const ob = truth.byDate.get(d);
    if (!ob) continue;
    const fc = {} as DayScore['fc'];
    for (const lead of [1, 3] as Lead[]) {
      const hourly = idx
        .map((i) => weightedMedian(MODELS.map((m) => ({ v: H[`temperature_2m_previous_day${lead}_${m.id}`]?.[i], w: w(m.id) })).filter((p): p is { v: number; w: number } => typeof p.v === 'number')))
        .filter((x): x is number => x != null);
      let wetW = 0, totW = 0;
      for (const m of MODELS) {
        const pr = idx.map((i) => H[`precipitation_previous_day${lead}_${m.id}`]?.[i]).filter((x: any) => typeof x === 'number');
        if (pr.length < 20) continue;
        totW += w(m.id);
        if (pr.reduce((a: number, b: number) => a + b, 0) >= wet) wetW += w(m.id);
      }
      fc[lead] = hourly.length >= 20 ? { hi: Math.max(...hourly), lo: Math.min(...hourly), wetShare: totW ? wetW / totW : null } : undefined;
    }
    const fcRaw = { 1: fc[1] && { ...fc[1] }, 3: fc[3] && { ...fc[3] } } as DayScore['fc'];
    const modelHi1: Record<string, number | null> = {};
    for (const m of MODELS) {
      const t = idx.map((i) => H[`temperature_2m_previous_day1_${m.id}`]?.[i]).filter((x: any) => typeof x === 'number');
      modelHi1[m.name] = t.length >= 20 ? Math.max(...t) : null;
    }
    rows.push({ date: d, obsHi: ob.hi, obsLo: ob.lo, obsPrecip: ob.precip, obsWet: ob.precip == null ? null : ob.precip >= wet, fc, fcRaw, modelHi1 });
  }
  if (rows.length < 7) return null;

  // Peak correction, walk-forward: day i is corrected using only the misses of days before it.
  const clip = u.temp === 'F' ? 8 : 4.5; // one front-timing bust shouldn't drag the offset around
  const cap = u.temp === 'F' ? 3 : 1.7; // never shift more than this
  const learn = (res: number[]) => {
    if (res.length < CAL_MIN) return 0;
    const xs = res.slice(-CAL_DAYS).map((x) => Math.max(-clip, Math.min(clip, x)));
    return Math.max(-cap, Math.min(cap, xs.reduce((a, b) => a + b, 0) / xs.length));
  };
  const offs = { 1: { hi: 0, lo: 0 }, 3: { hi: 0, lo: 0 } } as Record<Lead, Offsets>;
  let calDays = 0;
  for (const lead of [1, 3] as Lead[]) {
    for (const k of ['hi', 'lo'] as const) {
      const res: number[] = [];
      for (const r of rows) {
        const raw = r.fcRaw[lead]?.[k];
        const ob = k === 'hi' ? r.obsHi : r.obsLo;
        if (raw == null) continue;
        r.fc[lead]![k] = raw + learn(res);
        if (ob != null) res.push(ob - raw);
      }
      offs[lead][k] = learn(res);
      if (lead === 1 && k === 'hi') calDays = Math.min(res.length, CAL_DAYS);
    }
  }
  const cal: Calibration | null = calDays >= CAL_MIN ? { lead1: offs[1], lead3: offs[3], days: calDays } : null;

  const stats = (n: number): WindowStats => {
    const rs = rows.slice(-n);
    const lead = (l: Lead): LeadStats => {
      let k = 0, within = 0, eh = 0, el = 0, nl = 0, bias = 0, biasL = 0;
      let withinRaw = 0, ehRaw = 0, biasRaw = 0, biasLRaw = 0;
      for (const r of rs) {
        const f = r.fc[l];
        const g = r.fcRaw[l];
        if (!f || !g || f.hi == null || g.hi == null || r.obsHi == null) continue;
        const e = f.hi - r.obsHi;
        const eRaw = g.hi - r.obsHi;
        k++;
        eh += Math.abs(e);
        bias += e;
        if (Math.abs(e) <= tol) within++;
        ehRaw += Math.abs(eRaw);
        biasRaw += eRaw;
        if (Math.abs(eRaw) <= tol) withinRaw++;
        if (f.lo != null && g.lo != null && r.obsLo != null) {
          el += Math.abs(f.lo - r.obsLo);
          biasL += f.lo - r.obsLo;
          biasLRaw += g.lo - r.obsLo;
          nl++;
        }
      }
      return {
        n: k,
        within,
        maeHi: k ? eh / k : NaN,
        maeLo: nl ? el / nl : NaN,
        biasHi: k ? bias / k : NaN,
        biasLo: nl ? biasL / nl : NaN,
        withinRaw,
        maeHiRaw: k ? ehRaw / k : NaN,
        biasHiRaw: k ? biasRaw / k : NaN,
        biasLoRaw: nl ? biasLRaw / nl : NaN,
      };
    };
    const precip: PrecipStats = { hits: 0, misses: 0, falseAlarms: 0, correctDry: 0 };
    for (const r of rs) {
      const s = r.fc[1]?.wetShare;
      if (s == null || r.obsWet == null) continue;
      const said = s >= 0.4;
      if (said && r.obsWet) precip.hits++;
      else if (!said && r.obsWet) precip.misses++;
      else if (said) precip.falseAlarms++;
      else precip.correctDry++;
    }
    let bestModel: WindowStats['bestModel'] = null;
    for (const m of MODELS) {
      const errs = rs.filter((r) => r.modelHi1[m.name] != null && r.obsHi != null).map((r) => Math.abs(r.modelHi1[m.name]! - r.obsHi!));
      if (errs.length < Math.min(7, rs.length)) continue;
      const mae = errs.reduce((a, b) => a + b, 0) / errs.length;
      if (!bestModel || mae < bestModel.maeHi) bestModel = { name: m.name, maeHi: mae };
    }
    return { days: n, lead1: lead(1), lead3: lead(3), precip, bestModel };
  };

  return { place: placeName, truth: truth.label, estimated: truth.estimated, tol, unit: u.temp, rows, cal, w10: stats(10), w30: stats(30), updated: Date.now() };
}

// Sources whose daily high/low comes from hourly values and so share the missed-peak bias.
// NWS, Pirate Weather and Tomorrow.io publish true daily max/min and are left alone.
const HOURLY_BUILT = new Set([...MODELS.map((m) => m.id), 'metno']);

// Offset to apply to one source's high/low on forecast day i (0 = today), or null for none.
export function calibrationFor(cal: Calibration | null | undefined) {
  if (!cal) return undefined;
  return (sourceId: string, dayIndex: number): Offsets | null => (HOURLY_BUILT.has(sourceId) ? (dayIndex <= 1 ? cal.lead1 : cal.lead3) : null);
}

export async function fetchPreviousRuns(p: Place, u: Units): Promise<any> {
  const vars = ['temperature_2m', 'precipitation'];
  for (const l of [1, 3]) vars.push(`temperature_2m_previous_day${l}`, `precipitation_previous_day${l}`);
  const q = new URLSearchParams({
    latitude: String(p.lat),
    longitude: String(p.lon),
    hourly: vars.join(','),
    models: MODELS.map((m) => m.id).join(','),
    past_days: String(PAST),
    forecast_days: '1',
    timezone: 'auto',
    temperature_unit: u.temp === 'F' ? 'fahrenheit' : 'celsius',
    precipitation_unit: u.temp === 'F' ? 'inch' : 'mm',
  });
  return getJson(openMeteoUrl(`https://previous-runs-api.open-meteo.com/v1/forecast?${q}`));
}

const CACHE_MS = 6 * 3600e3;
const cacheKey = (p: Place, u: Units, weighted: boolean) => `skycast.scoreboard.v2.${p.lat.toFixed(3)},${p.lon.toFixed(3)}.${u.temp}.${weighted ? 'w' : 'u'}`;

export async function fetchScoreboard(p: Place, u: Units, weights?: Weights): Promise<Scoreboard | null> {
  const key = cacheKey(p, u, !!weights);
  try {
    const hit = await AsyncStorage.getItem(key);
    if (hit) {
      const sb = JSON.parse(hit) as Scoreboard;
      if (Date.now() - sb.updated < CACHE_MS) return sb;
    }
  } catch {}
  let prev: any;
  try {
    prev = await fetchPreviousRuns(p, u);
  } catch {
    return null;
  }
  const off = (prev.utc_offset_seconds as number) ?? 0;
  const today = ymd(new Date(Date.now() + off * 1000));
  const dates: string[] = Array.from(new Set((prev.hourly.time as string[]).map((t) => t.slice(0, 10)))).filter((d) => d < today);
  const truth = await stationDaily(p, u, dates);
  const sb = computeScoreboard(prev, truth, u, weights, p.name, today);
  if (sb) AsyncStorage.setItem(key, JSON.stringify(sb)).catch(() => {});
  return sb;
}

// One honest line for the Today screen. Null when there isn't enough data to say anything.
export function scoreboardLine(sb: Scoreboard): string | null {
  const s = sb.w10.lead1;
  if (s.n < 7) return null;
  const rough = sb.unit === 'F' ? 4 : 2;
  if (s.maeHi >= rough) return `Rough stretch: our highs were off ${Math.round(s.maeHi)}°${sb.unit} on average over the last ${s.n} days here`;
  return `Highs within ${sb.tol}°${sb.unit} on ${s.within} of the last ${s.n} days here${sb.estimated ? ' (estimated)' : ''}`;
}
