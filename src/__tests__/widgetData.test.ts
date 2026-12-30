// The widget must show the same numbers as the app: same weights, same peak correction, same consensus.
import { consensusDaily } from '../consensus';
import { calibrationFor, type Calibration } from '../scoreboard';
import { buildTimeline, writeWidgets } from '../widgetData';
import ForecastWidget from '../widgets/Forecast';
import { DATES, IDS, source } from '../__fixtures__/forecast';

jest.mock('../widgets/Forecast', () => ({ __esModule: true, default: { updateTimeline: jest.fn(), updateSnapshot: jest.fn(), reload: jest.fn() } }));

const flat = (hi: number, lo: number) => Array.from({ length: 10 }, (_, i) => ({ hi: hi + i, lo: lo + i, pop: 20 }));
const sources = [
  source(IDS.ecmwf, 'ECMWF', flat(38.4, 29.6), { hourly: true }),
  source(IDS.gfs, 'GFS (NOAA)', flat(39.4, 29.1), { hourly: true, peakHour: 14 }),
  source(IDS.icon, 'ICON (DWD)', flat(37.6, 30.2), { hourly: true, peakHour: 16 }),
  source(IDS.gem, 'GEM (Canada)', flat(40.9, 25.3), { hourly: true }),
  source(IDS.nws, 'NWS (official)', flat(41, 26)),
];
const weights = { ecmwf_ifs025: 1.14, icon_seamless: 1.03, gfs_seamless: 0.95, gem_seamless: 0.88 };
const cal: Calibration = { lead1: { hi: 1.5, lo: -1.26 }, lead3: { hi: 1.6, lo: -0.57 }, days: 21 };
const place = { name: 'Indianapolis', lat: 39.7684, lon: -86.1581 };

describe('widget data', () => {
  it('buildTimeline uses exactly the app consensus (weights + peak correction)', () => {
    const app = consensusDaily(sources, 'F', weights, calibrationFor(cal));
    const now = new Date(`${DATES[0]}T09:30:00`).getTime();
    const entries = buildTimeline({ place, unit: 'F', weights, cal, updated: now }, sources, now);
    expect(entries).toHaveLength(13);
    const days = entries[0].props.days;
    expect(days.map((d) => [d.date, d.hi, d.lo])).toEqual(app.slice(0, 4).map((d) => [d.date, d.hi, d.lo]));
    expect(days.map((d) => d.conf)).toEqual(app.slice(0, 4).map((d) => d.confidence));
  });

  it('writeWidgets pushes the same numbers to the native widget', async () => {
    const app = consensusDaily(sources, 'F', weights, calibrationFor(cal));
    await writeWidgets({ place, unit: 'F', weights, cal }, sources);
    const pushed = (ForecastWidget.updateTimeline as jest.Mock).mock.calls.at(-1)?.[0] as { props: { days: { date: string; hi: number; lo: number }[] } }[];
    expect(pushed?.length).toBeGreaterThan(0);
    for (const e of pushed) {
      for (const d of e.props.days) {
        const a = app.find((x) => x.date === d.date)!;
        expect([d.hi, d.lo]).toEqual([a.hi, a.lo]);
      }
    }
  });
});
