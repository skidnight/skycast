import AsyncStorage from '@react-native-async-storage/async-storage';
import { MODELS } from '../sources';
import {
  addDays,
  buildCapture,
  KEEP_DAYS,
  loadTrackFor,
  loadTrackIndex,
  localToday,
  logForecastSnapshot,
  MAX_TRACKS,
  mergeCapture,
  modelsWithData,
  nearestTrack,
  tracksToEvict,
  type TrackMeta,
} from '../trackRecord/snapshots';
import { previousRunsAllowed } from '../trackRecord/plan';
import { EST, forecastFetchedOn, localMs, MODEL_OFF } from '../__fixtures__/track';

const INDY = { name: 'Indianapolis', lat: 39.7684, lon: -86.1581 };

beforeEach(() => AsyncStorage.clear());

describe('previousRunsAllowed (Previous Runs backfill gate)', () => {
  it('defaults to allowed only on the free hosts (no key)', () => {
    expect(previousRunsAllowed(undefined, undefined)).toBe(true);
    expect(previousRunsAllowed('', undefined)).toBe(true);
    expect(previousRunsAllowed('key', undefined)).toBe(false); // e.g. Standard plan: on-device only
  });
  it('lets the flag force it on (plan includes Previous Runs) or off (test the Standard path)', () => {
    for (const on of ['1', 'true', 'YES', ' on ']) expect(previousRunsAllowed('key', on)).toBe(true);
    for (const off of ['0', 'false', 'no', 'off']) {
      expect(previousRunsAllowed('key', off)).toBe(false);
      expect(previousRunsAllowed(undefined, off)).toBe(false);
    }
    expect(previousRunsAllowed('key', 'maybe')).toBe(false); // unknown value = default
  });
  it('is on in tests/dev builds where neither env var is set', () => {
    expect(previousRunsAllowed()).toBe(true);
  });
});

describe('date helpers', () => {
  it('adds days across month/year ends and finds the place-local date', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(localToday(EST, Date.parse('2026-12-30T03:00:00Z'))).toBe('2026-12-29'); // 10pm in Indianapolis
    expect(localToday(9 * 3600, Date.parse('2026-12-29T16:00:00Z'))).toBe('2026-12-30'); // 1am in Tokyo
  });
});

describe('buildCapture', () => {
  const cap = buildCapture(forecastFetchedOn('2026-12-20'), 'F', 123)!;

  it("saves tomorrow (lead 1) and day 3 (lead 3), stamped with the place-local capture date and offset", () => {
    expect(cap.on).toBe('2026-12-20');
    expect(cap.off).toBe(EST);
    expect(Object.keys(cap.byDate).sort()).toEqual(['2026-12-21', '2026-12-23']);
    const s1 = cap.byDate['2026-12-21'][1]!;
    expect(cap.byDate['2026-12-21'][3]).toBeUndefined();
    expect(s1).toMatchObject({ on: '2026-12-20', at: 123, u: 'F' });
    expect(cap.byDate['2026-12-23'][3]!.on).toBe('2026-12-20');
  });

  it("keeps each model's 24 hourly temps for the target day and its daily precip; every source's daily numbers", () => {
    const s3 = cap.byDate['2026-12-23'][3]!;
    expect(Object.keys(s3.t).sort()).toEqual(MODELS.map((m) => m.id).sort());
    for (const id of Object.keys(s3.t)) {
      expect(s3.t[id]).toHaveLength(24);
      expect(Math.max(...(s3.t[id] as number[]))).toBeCloseTo(40 + (23 % 3) - 1 + MODEL_OFF[id], 1);
    }
    expect(s3.p.ecmwf_ifs025).toBe(0);
    expect(cap.byDate['2026-12-21'][1]!.d.nws).toEqual([41 + (21 % 3), 26, 30, null]);
    expect(modelsWithData(s3)).toBe(4);
  });

  it('is null without Open-Meteo models (nothing to grade later)', () => {
    expect(buildCapture(forecastFetchedOn('2026-12-20').filter((s) => s.id === 'nws'), 'F')).toBeNull();
    expect(buildCapture([], 'F')).toBeNull();
  });
});

describe('mergeCapture', () => {
  const meta = { key: 'k', name: 'Indy', lat: 1, lon: 2 };
  it('keeps the first snapshot of the day; a later refresh the same day changes nothing', () => {
    const a = mergeCapture(null, buildCapture(forecastFetchedOn('2026-12-20'), 'F', 1)!, meta, 1);
    expect(a.changed).toBe(true);
    const b = mergeCapture(a.track, buildCapture(forecastFetchedOn('2026-12-20'), 'F', 2)!, meta, 2);
    expect(b.changed).toBe(false);
    expect(b.track.days['2026-12-21'][1]!.at).toBe(1);
  });

  it('replaces an incomplete snapshot when a later one the same day has more models', () => {
    const a = mergeCapture(null, buildCapture(forecastFetchedOn('2026-12-20', { models: ['gfs_seamless'] }), 'F', 1)!, meta, 1);
    const b = mergeCapture(a.track, buildCapture(forecastFetchedOn('2026-12-20'), 'F', 2)!, meta, 2);
    expect(b.changed).toBe(true);
    expect(modelsWithData(b.track.days['2026-12-21'][1])).toBe(4);
  });

  it('adds the next day alongside and prunes target days older than KEEP_DAYS', () => {
    let t = mergeCapture(null, buildCapture(forecastFetchedOn('2026-11-01'), 'F')!, meta).track;
    t = mergeCapture(t, buildCapture(forecastFetchedOn('2026-11-02'), 'F')!, meta).track;
    expect(t.days['2026-11-03']).toEqual({ 1: expect.any(Object) }); // lead 1 from Nov 2 (Nov 1's lead 3 is Nov 4)
    expect(Object.keys(t.days).sort()).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
    const later = mergeCapture(t, buildCapture(forecastFetchedOn(addDays('2026-11-03', KEEP_DAYS)), 'F')!, meta);
    expect(later.changed).toBe(true);
    expect(Object.keys(later.track.days).sort()[0]).toBe('2026-11-03');
  });
});

describe('track lookup and eviction', () => {
  const m = (key: string, lat: number, lon: number, updated: number): TrackMeta => ({ key, name: key, lat, lon, off: 0, updated });
  it('matches a fetch to the nearest track within 3 km', () => {
    const idx = [m('a', 39.77, -86.16, 1), m('b', 39.79, -86.16, 1)];
    expect(nearestTrack(idx, 39.7705, -86.161)?.key).toBe('a');
    expect(nearestTrack(idx, 39.785, -86.16)?.key).toBe('b');
    expect(nearestTrack(idx, 40.5, -86.16)).toBeNull();
  });
  it('evicts the least recently captured non-saved tracks, never the one just written', () => {
    const idx = [m('saved-old', 10, 10, 1), m('old', 20, 20, 2), m('mid', 30, 30, 3), m('new', 40, 40, 4)];
    expect(tracksToEvict(idx, [{ name: 's', lat: 10, lon: 10 }], 'new', 2)).toEqual(['old', 'mid']);
    expect(tracksToEvict(idx, [], 'old', 3)).toEqual(['saved-old']);
    expect(tracksToEvict(idx, [], 'x', 4)).toEqual([]);
  });
});

describe('logForecastSnapshot (AsyncStorage)', () => {
  it('stores once per place per day and dedupes repeat fetches', async () => {
    expect(await logForecastSnapshot(INDY, 'F', forecastFetchedOn('2026-12-20'), localMs('2026-12-20', 8))).toBe(true);
    expect(await logForecastSnapshot(INDY, 'F', forecastFetchedOn('2026-12-20'), localMs('2026-12-20', 21))).toBe(false);
    // "My location" a few hundred metres away lands on the same track and keeps the real name
    expect(await logForecastSnapshot({ name: 'Current location', lat: 39.771, lon: -86.155 }, 'F', forecastFetchedOn('2026-12-21'), localMs('2026-12-21', 8))).toBe(true);
    const idx = await loadTrackIndex();
    expect(idx).toHaveLength(1);
    expect(idx[0].name).toBe('Indianapolis');
    const t = (await loadTrackFor(INDY))!;
    expect(Object.keys(t.days).sort()).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    expect(t.days['2026-12-21'][1]!.at).toBe(localMs('2026-12-20', 8));
  });

  it('serialises concurrent writes (foreground + background) without losing either', async () => {
    const chicago = { name: 'Chicago', lat: 41.88, lon: -87.63 };
    await Promise.all([
      logForecastSnapshot(INDY, 'F', forecastFetchedOn('2026-12-20')),
      logForecastSnapshot(chicago, 'F', forecastFetchedOn('2026-12-20')),
      logForecastSnapshot(INDY, 'F', forecastFetchedOn('2026-12-21')),
    ]);
    expect((await loadTrackIndex()).map((x) => x.name).sort()).toEqual(['Chicago', 'Indianapolis']);
    expect(Object.keys((await loadTrackFor(INDY))!.days)).toHaveLength(4);
  });

  it(`keeps at most ${MAX_TRACKS} places (saved places protected) and stays small`, async () => {
    const home = { name: 'Home', lat: 1, lon: 1 };
    await AsyncStorage.setItem('skycast.saved.v1', JSON.stringify([home]));
    await logForecastSnapshot(home, 'F', forecastFetchedOn('2026-12-01'), 1);
    for (let i = 0; i < MAX_TRACKS + 3; i++) await logForecastSnapshot({ name: `P${i}`, lat: 10 + i, lon: 10 }, 'F', forecastFetchedOn('2026-12-01'), 10 + i);
    const names = (await loadTrackIndex()).map((x) => x.name);
    expect(names).toHaveLength(MAX_TRACKS);
    expect(names).toContain('Home');
    expect(names).not.toContain('P0');
    expect(names).toContain(`P${MAX_TRACKS + 2}`);
    expect((await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('skycast.track.v1.'))).toHaveLength(MAX_TRACKS);

    // a place checked every day for 60 days keeps only KEEP_DAYS (+ the 3 days ahead) of snapshots
    for (let i = 0; i < 60; i++) await logForecastSnapshot(home, 'F', forecastFetchedOn(addDays('2026-12-02', i)), 100 + i);
    const t = (await loadTrackFor(home))!;
    const lastOn = addDays('2026-12-02', 59);
    expect(Object.keys(t.days).filter((d) => d < lastOn)).toHaveLength(KEEP_DAYS); // completed days kept
    expect(Object.keys(t.days).filter((d) => d >= lastOn)).toHaveLength(4); // today, tomorrow, and the two day-3 targets
    const bytes = (await AsyncStorage.getItem(`skycast.track.v1.${t.key}`))!.length;
    expect(bytes).toBeLessThan(110_000); // ~2 KB per target day
  });
});
