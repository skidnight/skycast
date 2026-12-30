// Forecast-change detection: compare today's/tomorrow's consensus with what the user last saw
// (in the app, or in our last notification) and describe material changes in one line.
// Pure functions only (no storage, no React Native) so they can run from Node for testing.
import type { ConsensusDay } from '../consensus';

export type Conf = ConsensusDay['confidence'];
export type DaySnap = { hi: number | null; lo: number | null; pop: number | null; conf: Conf };
// Baseline = the last values the user saw, per date, for one place + unit.
export type Baseline = { key: string; unit: 'F' | 'C'; days: Record<string, DaySnap>; updated: number };

export type ChangeKind = 'hi' | 'lo' | 'pop' | 'conf';
export type Change = { date: string; day: 'Today' | 'Tomorrow'; kind: ChangeKind; from: number | string; to: number | string; score: number };

// What counts as "material"
export const POP_SWING = 30; // percentage points
export const TEMP_SHIFT = { F: 5, C: 3 } as const;
export const RATE_LIMIT_MS = 6 * 3600e3; // max one forecast-change notification per place per 6 h

const TIER: Record<string, number> = { low: 0, medium: 1, high: 2 };
const rnd = (x: number) => Math.round(x);

export const snapOf = (d: ConsensusDay): DaySnap => ({ hi: d.hi, lo: d.lo, pop: d.pop, conf: d.confidence });

// Material changes for today (days[0]) and tomorrow (days[1]), biggest first. Dates the baseline
// doesn't cover are skipped (nothing to compare against yet).
export function diffForecast(prev: Record<string, DaySnap>, days: ConsensusDay[], unit: 'F' | 'C'): Change[] {
  const out: Change[] = [];
  const tShift = TEMP_SHIFT[unit];
  days.slice(0, 2).forEach((d, i) => {
    const p = prev[d.date];
    if (!p) return;
    const day = i === 0 ? 'Today' : 'Tomorrow';
    for (const kind of ['hi', 'lo'] as const) {
      const a = p[kind], b = d[kind];
      if (a == null || b == null) continue;
      const delta = Math.abs(rnd(b) - rnd(a));
      if (delta >= tShift) out.push({ date: d.date, day, kind, from: rnd(a), to: rnd(b), score: delta / tShift });
    }
    if (p.pop != null && d.pop != null) {
      const delta = Math.abs(rnd(d.pop) - rnd(p.pop));
      if (delta >= POP_SWING) out.push({ date: d.date, day, kind: 'pop', from: rnd(p.pop), to: rnd(d.pop), score: delta / POP_SWING });
    }
    const ta = TIER[p.conf], tb = TIER[d.confidence];
    if (ta != null && tb != null && ta !== tb) {
      // one tier step ranks just below a threshold-sized temp/precip change, two steps above it
      out.push({ date: d.date, day, kind: 'conf', from: p.conf, to: d.confidence, score: Math.abs(tb - ta) === 2 ? 1.5 : 0.9 });
    }
  });
  // biggest first; on ties prefer the nearer day
  return out.sort((x, y) => y.score - x.score || (x.day === 'Today' ? -1 : 1) - (y.day === 'Today' ? -1 : 1));
}

// "Tomorrow's high now 48°F (was 41°F) – models moved warmer"
export function describeChange(c: Change, unit: 'F' | 'C'): string {
  const day = c.day === 'Today' ? "Today's" : "Tomorrow's";
  const deg = `°${unit}`;
  switch (c.kind) {
    case 'hi':
    case 'lo':
      return `${day} ${c.kind === 'hi' ? 'high' : 'low'} now ${c.to}${deg} (was ${c.from}${deg}) – models moved ${(c.to as number) > (c.from as number) ? 'warmer' : 'colder'}`;
    case 'pop':
      return `${day} precip chance now ${c.to}% (was ${c.from}%) – models turned ${(c.to as number) > (c.from as number) ? 'wetter' : 'drier'}`;
    case 'conf':
      return `${day} forecast confidence now ${c.to} (was ${c.from}) – models ${TIER[c.to as string] > TIER[c.from as string] ? 'agree more' : 'disagree more'}`;
  }
}

// Notification copy: lead with the biggest change, add a second one if there is one.
export function changeNotification(placeLabel: string, changes: Change[], unit: 'F' | 'C'): { title: string; body: string } {
  const lines = changes.slice(0, 2).map((c) => describeChange(c, unit));
  return { title: `Forecast change · ${placeLabel}`, body: lines.join('. ') + '.' };
}

// Next baseline. 'seen' = the user just saw these numbers (app showed them, or we notified), so
// overwrite today/tomorrow. 'fill' = background refresh without a notification: only add dates we
// had nothing for, so slow drift still adds up against what the user last saw.
export function mergeBaseline(prev: Baseline | null, key: string, unit: 'F' | 'C', days: ConsensusDay[], mode: 'seen' | 'fill', now = Date.now()): Baseline {
  const same = !!prev && prev.key === key && prev.unit === unit;
  const out: Record<string, DaySnap> = {};
  const first = days[0]?.date;
  if (same) for (const [date, s] of Object.entries(prev!.days)) if (!first || date >= first) out[date] = s; // drop past days
  for (const d of days.slice(0, 2)) if (mode === 'seen' || !out[d.date]) out[d.date] = snapOf(d);
  return { key, unit, days: out, updated: now };
}
