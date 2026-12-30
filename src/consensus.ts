// Correlate several sources into one forecast + an agreement/confidence signal.
import type { SourceForecast } from './sources';

export type Spread = { min: number; max: number; n: number };

// One source's numbers for a day. hi/lo are exactly what feeds the consensus (peak-corrected when adj is
// set), so the rows the app shows always bracket the consensus; rawHi/rawLo are the source's own output.
export type PerSource = {
  id: string;
  name: string;
  hi: number | null;
  lo: number | null;
  rawHi: number | null;
  rawLo: number | null;
  adj: { hi: number; lo: number } | null; // peak correction added to rawHi/rawLo, null when none
  pop: number | null;
  code: number | null;
};

export type ConsensusDay = {
  date: string;
  hi: number | null;
  lo: number | null;
  pop: number | null;
  precip: number | null;
  wind: number | null;
  code: number | null;
  hiSpread: Spread | null;
  popSpread: Spread | null;
  confidence: 'high' | 'medium' | 'low' | 'n/a';
  agreeWet: number; // how many sources expect precip (pop >= 40 or wet code)
  sources: number;
  perSource: PerSource[];
  text?: string;
};

// n = how many sources have a temperature for that hour (1 = no range to show)
export type ConsensusHour = { time: string; temp: number | null; tMin: number | null; tMax: number | null; pop: number | null; code: number | null; n: number };

const nums = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === 'number' && !isNaN(x));

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// Weighted median: smallest value where cumulative weight reaches half the total.
export function weightedMedian(pairs: { v: number; w: number }[]): number | null {
  const ps = pairs.filter((p) => p.w > 0);
  if (!ps.length) return null;
  if (ps.every((p) => p.w === ps[0].w)) return median(ps.map((p) => p.v));
  const s = [...ps].sort((a, b) => a.v - b.v);
  const total = s.reduce((a, p) => a + p.w, 0);
  let acc = 0;
  for (let i = 0; i < s.length; i++) {
    acc += s[i].w;
    if (acc > total / 2) return s[i].v;
    if (acc === total / 2) return (s[i].v + s[i + 1].v) / 2;
  }
  return s[s.length - 1].v;
}
const weightedMean = (pairs: { v: number; w: number }[]) => {
  const tw = pairs.reduce((a, p) => a + p.w, 0);
  return tw > 0 ? pairs.reduce((a, p) => a + p.v * p.w, 0) / tw : null;
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const spread = (xs: number[]): Spread | null => (xs.length ? { min: Math.min(...xs), max: Math.max(...xs), n: xs.length } : null);

export const isWetCode = (c: number | null) => c != null && c >= 51;

// Pick the representative weather code: group codes into categories, majority vote,
// ties go to the more significant (wetter / stormier) category.
function voteCode(codes: number[]): number | null {
  if (!codes.length) return null;
  const cat = (c: number) => (c >= 95 ? 6 : c >= 71 && c <= 86 && c !== 80 && c !== 81 && c !== 82 ? 5 : c >= 51 ? 4 : c >= 45 ? 3 : c >= 2 ? 2 : c === 1 ? 1 : 0);
  const counts = new Map<number, number[]>();
  for (const c of codes) counts.set(cat(c), [...(counts.get(cat(c)) ?? []), c]);
  let best: [number, number[]] | null = null;
  for (const e of counts) {
    if (!best || e[1].length > best[1].length || (e[1].length === best[1].length && e[0] > best[0])) best = e;
  }
  return median(best![1]) != null ? Math.round(median(best![1])!) : null;
}

// weights: source id -> weight from verification (missing = 1, i.e. an average model)
export type Weights = Record<string, number> | null | undefined;
const wOf = (w: Weights, id: string) => w?.[id] ?? 1;
const wpairs = <T,>(rows: T[], val: (r: T) => number | null | undefined, id: (r: T) => string, w: Weights) =>
  rows.map((r) => ({ v: val(r), w: wOf(w, id(r)) })).filter((p): p is { v: number; w: number } => typeof p.v === 'number' && !isNaN(p.v));

// adjust: optional per-source, per-day offsets for high/low (the scoreboard's peak correction). It feeds
// the consensus high/low, the spread and perSource hi/lo alike (raw numbers kept in rawHi/rawLo), so every
// number on screen comes from the same corrected values.
export type Adjust = (sourceId: string, dayIndex: number) => { hi: number; lo: number } | null;

export function consensusDaily(sources: SourceForecast[], tempUnit: 'F' | 'C', weights?: Weights, adjust?: Adjust): ConsensusDay[] {
  // the models' 10-day calendar; without them (Open-Meteo unavailable) every date any source covers
  const full = sources.find((s) => s.daily.length >= 10);
  const dates = full ? full.daily.map((d) => d.date) : Array.from(new Set(sources.flatMap((s) => s.daily.map((d) => d.date)))).sort();
  const tight = tempUnit === 'F' ? 4 : 2;
  const loose = tempUnit === 'F' ? 8 : 4.5;
  return dates.map((date, di) => {
    const rows = sources
      .map((s) => ({ s, d: s.daily.find((x) => x.date === date) }))
      .filter((r) => r.d)
      .map((r) => {
        const a = adjust?.(r.s.id, di);
        const adj = a && (a.hi || a.lo) ? { hi: a.hi, lo: a.lo } : null;
        return { ...r, adj, hi: r.d!.hi == null ? null : r.d!.hi + (adj?.hi ?? 0), lo: r.d!.lo == null ? null : r.d!.lo + (adj?.lo ?? 0) };
      });
    const his = nums(rows.map((r) => r.hi));
    const pops = nums(rows.map((r) => r.d!.pop));
    const codes = nums(rows.map((r) => r.d!.code));
    const hiSpread = spread(his);
    const range = hiSpread ? hiSpread.max - hiSpread.min : 0;
    const wetVotes = rows.filter((r) => (r.d!.pop ?? 0) >= 40 || isWetCode(r.d!.code)).length;
    const n = rows.filter((r) => r.d!.hi != null || r.d!.code != null).length;
    // precip disagreement (half the sources say wet, half dry) also lowers confidence
    const split = n >= 3 && wetVotes > 0 && wetVotes < n && Math.min(wetVotes, n - wetVotes) / n >= 0.34;
    let confidence: ConsensusDay['confidence'] = 'n/a';
    if (his.length >= 2) confidence = range <= tight && !split ? 'high' : range <= loose ? 'medium' : 'low';
    // two sources agreeing is thin evidence (e.g. only NWS + MET Norway while Open-Meteo is unavailable)
    if (confidence === 'high' && (split || his.length < 3)) confidence = 'medium';
    return {
      date,
      hi: weightedMedian(wpairs(rows, (r) => r.hi, (r) => r.s.id, weights)),
      lo: weightedMedian(wpairs(rows, (r) => r.lo, (r) => r.s.id, weights)),
      pop: pops.length ? Math.round(weightedMean(wpairs(rows, (r) => r.d!.pop, (r) => r.s.id, weights))!) : null,
      precip: median(nums(rows.map((r) => r.d!.precip))),
      wind: median(nums(rows.map((r) => r.d!.wind))),
      code: voteCode(codes),
      hiSpread,
      popSpread: spread(pops),
      confidence,
      agreeWet: wetVotes,
      sources: n,
      perSource: rows.map((r) => ({ id: r.s.id, name: r.s.name, hi: r.hi, lo: r.lo, rawHi: r.d!.hi, rawLo: r.d!.lo, adj: r.adj, pop: r.d!.pop, code: r.d!.code })),
      text: sources.find((s) => s.text?.[date])?.text?.[date],
    };
  });
}

export function consensusHourly(sources: SourceForecast[], date: string, weights?: Weights): ConsensusHour[] {
  const withHourly = sources.filter((s) => s.hourly.length);
  if (!withHourly.length) return [];
  // the first hourly source's hours (the models'); if it has none that day (e.g. MET Norway's hourly steps
  // stop after ~2.5 days), every hour any source has
  let times = withHourly[0].hourly.map((h) => h.time).filter((t) => t.startsWith(date));
  if (!times.length) times = Array.from(new Set(withHourly.flatMap((s) => s.hourly.map((h) => h.time).filter((t) => t.startsWith(date))))).sort();
  return times.map((time) => {
    const pairs = withHourly.map((s) => ({ s, h: s.hourly.find((h) => h.time === time) })).filter((x) => x.h);
    const hs = pairs.map((x) => x.h);
    const temps = nums(hs.map((h) => h!.temp));
    const pops = nums(hs.map((h) => h!.pop));
    return {
      time,
      temp: weightedMedian(wpairs(pairs, (x) => x.h!.temp, (x) => x.s.id, weights)),
      tMin: temps.length ? Math.min(...temps) : null,
      tMax: temps.length ? Math.max(...temps) : null,
      pop: pops.length ? Math.round(mean(pops)!) : null,
      code: voteCode(nums(hs.map((h) => h!.code))),
      n: temps.length,
    };
  });
}

// One-line plain-English take on how much the sources agree.
export function agreementSummary(d: ConsensusDay, unit: 'F' | 'C'): string {
  if (d.sources < 2 || !d.hiSpread) return 'Single source';
  const r = Math.round(d.hiSpread.max - d.hiSpread.min);
  const wet = d.agreeWet;
  const precipTxt = wet === 0 ? 'all keep it dry' : wet === d.sources ? `all ${wet} expect precip` : `${wet} of ${d.sources} expect precip`;
  return `${d.sources} sources, highs within ${r}°${unit}, ${precipTxt}`;
}
