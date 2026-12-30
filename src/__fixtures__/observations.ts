// Fixture builders for the observation / peak-correction fallback tests (no network). Not a test file.
import { diurnal } from './forecast';

const pad = (n: number) => String(n).padStart(2, '0');
const fToC = (f: number) => ((f - 32) * 5) / 9;
// METAR temperature groups: tenths of a degree C, sign digit first ("1022" = -2.2C)
const tg = (c: number) => `${c < 0 ? 1 : 0}${String(Math.round(Math.abs(c) * 10)).padStart(3, '0')}`;
const whole = (c: number) => `${c < 0 ? 'M' : ''}${pad(Math.round(Math.abs(c)))}`;

export type MetarOpts = {
  minute?: number; // routine METAR minute past the hour (default :54)
  with24h?: boolean; // add the 24-hour max/min group to the day's last METAR (default true)
  precipHours?: Record<number, number>; // local hour -> inches in that hour's routine METAR
  skipHours?: number[]; // local hours with no METAR at all
  ao2?: boolean; // station has a precip sensor (default true)
  extra?: (h: number) => string; // extra remark tokens for local hour h
};

// One day of api.weather.gov observation features for a station whose air follows a smooth diurnal
// curve between lo and hi (deg F); offH is the place's UTC offset in hours (e.g. -5).
export function metarDay(date: string, offH: number, hi: number, lo: number, o: MetarOpts = {}) {
  const minute = o.minute ?? 54;
  const curve = diurnal(date, lo, hi);
  const out: any[] = [];
  for (let h = 0; h < 24; h++) {
    if (o.skipHours?.includes(h)) continue;
    const ms = Date.parse(`${date}T${pad(h)}:${pad(minute)}:00Z`) - offH * 3600e3;
    const d = new Date(ms);
    const c = fToC(curve[h].temp!);
    const rmk = [o.ao2 === false ? 'AO1' : 'AO2', 'SLP187', `T${tg(c)}${tg(c - 2)}`];
    const p = o.precipHours?.[h];
    if (p) rmk.push(`P${String(Math.round(p * 100)).padStart(4, '0')}`);
    if (h === 23 && o.with24h !== false) rmk.push(`4${tg(fToC(hi))}${tg(fToC(lo))}`);
    if (o.extra) rmk.push(o.extra(h));
    const z = `${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z`;
    out.push({
      properties: {
        timestamp: d.toISOString().replace('.000Z', '+00:00'),
        rawMessage: `KTST ${z} 00000KT 10SM CLR ${whole(c)}/${whole(c - 2)} A3007 RMK ${rmk.join(' ')}`,
        temperature: { unitCode: 'wmoUnit:degC', value: Math.round(c * 10) / 10 },
      },
    });
  }
  return out;
}

// An IEM /api/1/daily.json response for one month from a date -> {hi, lo, precip} map (deg F / inches).
export function iemMonth(byDate: Record<string, { hi: number | null; lo: number | null; precip?: number | null }>, year: number, month: number) {
  const prefix = `${year}-${pad(month)}`;
  return {
    data: Object.entries(byDate)
      .filter(([d]) => d.startsWith(prefix))
      .map(([date, x]) => ({ station: 'TST', date, max_tmpf: x.hi, min_tmpf: x.lo, precip: x.precip ?? 0 })),
  };
}

// N consecutive dates ending the day before `today` (YYYY-MM-DD).
export function daysBefore(today: string, n: number): string[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(t - (n - i) * 864e5).toISOString().slice(0, 10));
}

type Reply = 'hang' | 'neterr' | number | { body: any };
// A fetch double routing by URL prefix/regex. A number replies with that HTTP status; 'hang' never answers.
export function routeFetch(routes: [RegExp, Reply | ((url: string) => Reply)][]) {
  const calls: string[] = [];
  const fn = jest.fn(async (input: any) => {
    const url = String(input);
    calls.push(url);
    const hit = routes.find(([re]) => re.test(url));
    const r = hit ? (typeof hit[1] === 'function' ? hit[1](url) : hit[1]) : 404;
    if (r === 'hang') return new Promise<never>(() => {});
    if (r === 'neterr') throw new TypeError('Network request failed');
    if (typeof r === 'number') return { ok: r >= 200 && r < 300, status: r, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => r.body };
  });
  globalThis.fetch = fn as any;
  return { calls, fn };
}
