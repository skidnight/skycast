// Correlate several sources into one forecast + an agreement/confidence signal.
import type { SourceForecast } from './sources';

export type Spread = { min: number; max: number; n: number };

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
  perSource: { id: string; name: string; hi: number | null; lo: number | null; pop: number | null; code: number | null }[];
  text?: string;
};

export type ConsensusHour = { time: string; temp: number | null; tMin: number | null; tMax: number | null; pop: number | null; code: number | null };

const nums = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === 'number' && !isNaN(x));

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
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

export function consensusDaily(sources: SourceForecast[], tempUnit: 'F' | 'C'): ConsensusDay[] {
  const dates = sources.find((s) => s.daily.length >= 10)?.daily.map((d) => d.date) ?? sources[0]?.daily.map((d) => d.date) ?? [];
  const tight = tempUnit === 'F' ? 4 : 2;
  const loose = tempUnit === 'F' ? 8 : 4.5;
  return dates.map((date) => {
    const rows = sources.map((s) => ({ s, d: s.daily.find((x) => x.date === date) })).filter((r) => r.d);
    const his = nums(rows.map((r) => r.d!.hi));
    const los = nums(rows.map((r) => r.d!.lo));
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
    if (confidence === 'high' && split) confidence = 'medium';
    return {
      date,
      hi: median(his),
      lo: median(los),
      pop: pops.length ? Math.round(mean(pops)!) : null,
      precip: median(nums(rows.map((r) => r.d!.precip))),
      wind: median(nums(rows.map((r) => r.d!.wind))),
      code: voteCode(codes),
      hiSpread,
      popSpread: spread(pops),
      confidence,
      agreeWet: wetVotes,
      sources: n,
      perSource: rows.map((r) => ({ id: r.s.id, name: r.s.name, hi: r.d!.hi, lo: r.d!.lo, pop: r.d!.pop, code: r.d!.code })),
      text: sources.find((s) => s.text?.[date])?.text?.[date],
    };
  });
}

export function consensusHourly(sources: SourceForecast[], date: string): ConsensusHour[] {
  const withHourly = sources.filter((s) => s.hourly.length);
  if (!withHourly.length) return [];
  const times = withHourly[0].hourly.map((h) => h.time).filter((t) => t.startsWith(date));
  return times.map((time) => {
    const hs = withHourly.map((s) => s.hourly.find((h) => h.time === time)).filter(Boolean);
    const temps = nums(hs.map((h) => h!.temp));
    const pops = nums(hs.map((h) => h!.pop));
    return {
      time,
      temp: median(temps),
      tMin: temps.length ? Math.min(...temps) : null,
      tMax: temps.length ? Math.max(...temps) : null,
      pop: pops.length ? Math.round(mean(pops)!) : null,
      code: voteCode(nums(hs.map((h) => h!.code))),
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
