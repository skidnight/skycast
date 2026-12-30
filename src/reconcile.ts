// Keep the numbers on screen consistent with each other. SkyCast's pitch is showing its receipts, so the
// consensus high/low must be traceable to the per-source rows next to it, and the hour-by-hour strip
// must not silently disagree with the daily high/low. Pure functions, unit-tested.
import type { ConsensusDay, ConsensusHour } from './consensus';

const nums = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === 'number' && !isNaN(x));
const rnd = (x: number) => Math.round(x);

// "+0.8°" / "−1.5°" (true minus sign, one decimal)
export const signedDeg = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}°`;

// The invariant: the consensus high/low (as displayed, i.e. rounded) lies within the min/max of the
// displayed per-source values it was computed from. Holds by construction because perSource hi/lo are
// the exact (peak-corrected) values fed to the weighted median; this guards against regressions.
export function reconciles(d: ConsensusDay): boolean {
  const ok = (c: number | null, vals: number[]) => c == null || (vals.length > 0 && rnd(c) >= rnd(Math.min(...vals)) && rnd(c) <= rnd(Math.max(...vals)));
  return ok(d.hi, nums(d.perSource.map((p) => p.hi))) && ok(d.lo, nums(d.perSource.map((p) => p.lo)));
}

// The peak correction applied on this day (same offset for every hourly-built source), or null.
export function peakCorrection(d: ConsensusDay): { hi: number; lo: number } | null {
  return d.perSource.find((p) => p.adj)?.adj ?? null;
}

// One-line caption for the hourly strip when its peak/trough doesn't match the daily high/low.
// Each hour is the middle model for that hour; models peak at different hours, so that line runs
// flatter than the daily high/low, which are the middle of each source's own high/low (plus peak
// correction). Returns null when the strip already agrees with the daily numbers.
export function hourlyNote(d: ConsensusDay, hours: ConsensusHour[]): string | null {
  const temps = nums(hours.map((h) => h.temp));
  if (!temps.length) return null;
  const hMax = rnd(Math.max(...temps));
  const hMin = rnd(Math.min(...temps));
  const dHi = d.hi == null ? null : rnd(d.hi);
  const dLo = d.lo == null ? null : rnd(d.lo);
  const hiGap = dHi != null && dHi !== hMax;
  const loGap = dLo != null && dLo !== hMin;
  if (!hiGap && !loGap) return null;
  const corr = peakCorrection(d);
  const corrTxt = corr
    ? ` (including the peak correction, ${[corr.hi ? `${signedDeg(corr.hi)} on highs` : '', corr.lo ? `${signedDeg(corr.lo)} on lows` : ''].filter(Boolean).join(', ')})`
    : '';
  // only one source has hourly data (e.g. Open-Meteo unavailable): there's no "middle model" to explain
  const single = hours.every((h) => h.n <= 1);
  const flatter = !single && (!hiGap || hMax < dHi!) && (!loGap || hMin > dLo!);
  if (flatter) {
    const parts = [hiGap ? `peaks at ${hMax}° vs the ${dHi}° high` : '', loGap ? `bottoms out at ${hMin}° vs the ${dLo}° low` : ''].filter(Boolean);
    return `The strip ${parts.join(' and ')}: models peak at different hours, so the hour-by-hour middle runs flatter than the daily numbers, which are the middle of each source's own high and low${corrTxt}.`;
  }
  const strip = single ? 'the strip is the one source with hourly data' : 'the strip is the middle model each hour';
  return `The daily high/low (${dHi ?? '—'}°/${dLo ?? '—'}°) come from each source's own daily numbers${corrTxt}, including sources without hourly data; ${strip} (${hMin}–${hMax}°), so they can differ.`;
}
