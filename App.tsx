import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { fetchForecast, FOREGROUND_ONLY, isModelSource, OPTIONAL_SOURCES, shortSourceName, type Place, type SourceForecast } from './src/sources';
import { fallbackNotice, type OpenMeteoStatus } from './src/openMeteoGate';
import { searchPlacesWithFallback } from './src/placeSearch';
import { fetchVerification, type Verification } from './src/verification';
import { DEFAULT_PREFS, loadPrefs, loadSaved, placeKey, storePrefs, storeSaved, type Prefs } from './src/storage';
import { agreementSummary, consensusDaily, consensusHourly, type ConsensusDay } from './src/consensus';
import { wx } from './src/weatherCodes';
import Radar from './src/Radar';
import { calibrationFor, type WindowStats } from './src/scoreboard';
import { buildingLine, fetchTrackRecord, type TrackRecord } from './src/trackRecord/trackRecord';
import { logForecastSnapshot } from './src/trackRecord/snapshots';
import { previousRunsAllowed } from './src/trackRecord/plan';
import { writeWidgets } from './src/widgetData';
import { registerBackgroundRefresh } from './src/backgroundRefresh';
import SourceTable, { HourlyNote, ModelHighsNote } from './src/SourceTable';
import AttributionFooter from './src/AttributionFooter';
import { fetchNwsAlerts, type NwsAlert } from './src/alerts/nws';
import AlertBanner from './src/alerts/AlertBanner';
import { AlertSettingsButton } from './src/alerts/AlertSettings';
import { useForecastSeen } from './src/alerts/useForecastSeen';

const DEFAULT: Place = { name: 'Indianapolis', lat: 39.7684, lon: -86.1581, admin1: 'Indiana', country: 'US' };
type Tab = 'today' | '10day' | 'radar' | 'sources';
const C = { bg: '#0b1220', card: '#131c2e', line: '#22304a', text: '#e5edf7', dim: '#8ea0bb', accent: '#3b82f6', wet: '#38bdf8' };
const CONF = { high: '#22c55e', medium: '#eab308', low: '#ef4444', 'n/a': '#64748b' } as const;

const r = (x: number | null | undefined) => (x == null ? '—' : String(Math.round(x)));
const dayName = (date: string, i: number) =>
  i === 0 ? 'Today' : new Date(date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' });
const hourName = (t: string) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric' });

export default function App() {
  return (
    <SafeAreaProvider>
      <SkyCast />
    </SafeAreaProvider>
  );
}

function SkyCast() {
  const [ready, setReady] = useState(false);
  const [place, setPlace] = useState<Place>(DEFAULT);
  const [unit, setUnit] = useState<'F' | 'C'>('F');
  const [weightOn, setWeightOn] = useState(DEFAULT_PREFS.weightByAccuracy);
  const [saved, setSaved] = useState<Place[]>([]);
  const [alerts, setAlerts] = useState<NwsAlert[]>([]);
  const [verif, setVerif] = useState<Verification | null>(null);
  const [verifLoading, setVerifLoading] = useState(true);
  const [track, setTrack] = useState<TrackRecord | null>(null);
  const [sbLoading, setSbLoading] = useState(false);
  const [sources, setSources] = useState<SourceForecast[]>([]);
  const [omStatus, setOmStatus] = useState<OpenMeteoStatus>({ ok: true }); // why the models are missing, if they are
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('today');
  const [radarH, setRadarH] = useState(520);
  const [dayIdx, setDayIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [searchNote, setSearchNote] = useState<string | null>(null); // e.g. city search unavailable
  const [sbOpen, setSbOpen] = useState(false); // scoreboard stays collapsed until "Details" is tapped
  const [linkDate, setLinkDate] = useState<string | null>(null); // from a widget tap: skycast://day/YYYY-MM-DD

  const load = useCallback(async () => {
    if (!ready) return;
    setLoading(true);
    setErr(null);
    // alerts + verification are secondary: never block or fail the main forecast
    fetchNwsAlerts(place).then(setAlerts);
    setVerifLoading(true);
    fetchVerification(place, { temp: unit })
      .then(setVerif)
      .catch(() => setVerif(null))
      .finally(() => setVerifLoading(false));
    try {
      // Open-Meteo refused or paused (openMeteoGate.ts): still a forecast, from NWS / MET Norway / keyed sources
      const fc = await fetchForecast(place, { temp: unit });
      setSources(fc.sources);
      setOmStatus(fc.openMeteo);
      // track record: save what the models say about tomorrow and day 3 (once per place per day, on-device)
      logForecastSnapshot(place, unit, fc.sources);
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, [place, unit, ready]);
  useEffect(() => void load(), [load]);

  const goToMyLocation = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const pos = await Location.getCurrentPositionAsync({});
      setPlace({ name: 'Current location', lat: pos.coords.latitude, lon: pos.coords.longitude });
      setDayIdx(0);
    } catch {}
  }, []);

  // restore prefs + saved places; fall back to device location on first run
  useEffect(() => {
    (async () => {
      const [prefs, sv] = await Promise.all([loadPrefs(), loadSaved()]);
      setUnit(prefs.unit);
      setWeightOn(prefs.weightByAccuracy);
      setSaved(sv);
      if (prefs.lastPlace) setPlace(prefs.lastPlace);
      setReady(true);
      if (!prefs.lastPlace) goToMyLocation();
    })();
  }, [goToMyLocation]);

  useEffect(() => {
    if (!ready) return;
    const prefs: Prefs = { unit, weightByAccuracy: weightOn, lastPlace: place.name === 'Current location' ? undefined : place };
    storePrefs(prefs);
  }, [ready, unit, weightOn, place]);

  const isSaved = saved.some((p) => placeKey(p) === placeKey(place));
  const toggleSave = () => {
    const next = isSaved ? saved.filter((p) => placeKey(p) !== placeKey(place)) : [...saved, place];
    setSaved(next);
    storeSaved(next);
  };
  const pick = (p: Place) => {
    setPlace(p);
    setQuery('');
    setResults([]);
    setSearchNote(null);
    setDayIdx(0);
  };

  useEffect(() => {
    let live = true; // ignore answers for a query the user has already typed past
    const t = setTimeout(
      () =>
        searchPlacesWithFallback(query).then((r) => {
          if (!live) return;
          setResults(r.places);
          setSearchNote(query.trim().length >= 2 ? r.note : null);
        }),
      300,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const weights = weightOn ? verif?.weights : undefined;
  // only this place's track record (a previous place's can still be in state while the new one loads)
  const tr = track && track.place === place.name && track.unit === unit ? track : null;
  const sb = tr?.sb ?? null;
  // peak correction learned by the scoreboard for this place (hourly-built highs run cool, lows warm)
  const cal = sb ? sb.cal : null;
  const days = useMemo(() => consensusDaily(sources, unit, weights, calibrationFor(cal)), [sources, unit, weights, cal]);
  const day = days[dayIdx];

  // scoreboard waits for verification so it grades the same weighted consensus the app shows
  useEffect(() => {
    if (!ready || verifLoading) return;
    let live = true;
    setSbLoading(true);
    fetchTrackRecord(place, { temp: unit }, weights)
      .then((x) => live && setTrack(x))
      .catch(() => live && setTrack(null))
      .finally(() => live && setSbLoading(false));
    return () => {
      live = false;
    };
  }, [ready, verifLoading, place, unit, weights]);
  const hasScore = !!sb;

  // Widgets: rewrite their data whenever the app has a fresh forecast. Together with the
  // background task this is the only refresh path (no server, no push).
  useEffect(() => {
    if (!ready || !sources.length) return;
    writeWidgets({ place, unit, weights: weights ?? null, cal }, sources);
  }, [ready, sources, weights, cal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    registerBackgroundRefresh();
    const open = (url: string | null | undefined) => {
      const m = url?.match(/day\/(\d{4}-\d{2}-\d{2})/);
      if (m) {
        setTab('today');
        setLinkDate(m[1]);
      }
    };
    Linking.getInitialURL().then(open).catch(() => {});
    const sub = Linking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!linkDate || !days.length) return;
    const i = days.findIndex((d) => d.date === linkDate);
    if (i >= 0) setDayIdx(i);
    setLinkDate(null);
  }, [linkDate, days]);
  const hours = useMemo(() => (day ? consensusHourly(sources, day.date, weights) : []), [sources, day, weights]);
  const hourlyFrom = useMemo(() => (day ? sources.filter((x) => x.hourly.some((h) => h.time.startsWith(day.date))).map(shortSourceName) : []), [sources, day]);
  // Baseline for forecast-change alerts, built from the sources the background check can fetch (no MET
  // Norway there) so a different source mix isn't reported as a change. Not recorded while the models are
  // missing: the last full forecast stays the baseline.
  const alertDays = useMemo(
    () => consensusDaily(sources.filter((x) => !FOREGROUND_ONLY.has(x.id)), unit, weights, calibrationFor(cal)),
    [sources, unit, weights, cal],
  );
  useForecastSeen(ready && omStatus.ok, place, unit, sources, alertDays);
  const notice = useMemo(() => fallbackNotice(omStatus, sources.filter((x) => !isModelSource(x)).map(shortSourceName)), [omStatus, sources]);

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="light" />
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.place}>{place.name}</Text>
          <Text style={s.dim}>{[place.admin1, place.country].filter(Boolean).join(', ') || `${place.lat.toFixed(2)}, ${place.lon.toFixed(2)}`}</Text>
        </View>
        <Pressable onPress={toggleSave} style={[s.pill, { marginRight: 8 }]} accessibilityLabel={isSaved ? 'Remove saved location' : 'Save location'}>
          <Text style={[s.pillText, isSaved && { color: '#facc15' }]}>{isSaved ? '★' : '☆'}</Text>
        </Pressable>
        <AlertSettingsButton place={place} style={[s.pill, { marginRight: 8 }]} textStyle={s.pillText} />
        <Pressable onPress={() => setUnit(unit === 'F' ? 'C' : 'F')} style={s.pill}>
          <Text style={s.pillText}>°{unit}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 10 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, alignItems: 'center' }}>
        <Pressable onPress={goToMyLocation} style={[s.chip, place.name === 'Current location' && s.chipOn]}>
          <Text style={[s.small, { color: '#fff' }]}>📍 My location</Text>
        </Pressable>
        {saved.map((p) => (
          <Pressable key={placeKey(p)} onPress={() => pick(p)} style={[s.chip, placeKey(p) === placeKey(place) && s.chipOn]}>
            <Text style={[s.small, { color: '#fff' }]}>★ {p.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search a city…" placeholderTextColor={C.dim} style={s.search} />
      {searchNote && <Text style={[s.small, { color: C.dim, marginHorizontal: 18, marginTop: 4 }]}>{searchNote}</Text>}
      {results.length > 0 && (
        <View style={s.results}>
          {results.map((p) => (
            <Pressable key={`${p.lat},${p.lon}`} style={s.resultRow} onPress={() => pick(p)}>
              <Text style={s.text}>{p.name}</Text>
              <Text style={s.dim}>{[p.admin1, p.country].filter(Boolean).join(', ')}</Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={s.tabs}>
        {(['today', '10day', 'radar', 'sources'] as Tab[]).map((t) => (
          <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabOn]}>
            <Text style={[s.tabText, tab === t && { color: '#fff' }]}>{{ today: 'Daily', '10day': '10-Day', radar: 'Radar', sources: 'Sources' }[t]}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'radar' ? (
        <View style={{ flex: 1, padding: 12 }} onLayout={(e) => setRadarH(e.nativeEvent.layout.height)}>
          {/* Fit the map to the space left on screen; on mobile web keep clear of the browser's bottom toolbar. */}
          <Radar lat={place.lat} lon={place.lon} height={Math.max(260, Math.min(560, radarH - 24 - (Platform.OS === 'web' ? 64 : 0)))} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#fff" />}>
          {err && <Text style={{ color: CONF.low }}>Couldn't load: {err}</Text>}
          {notice && days.length > 0 && (
            <Text style={s.notice} accessibilityRole="alert">
              {notice}
            </Text>
          )}
          {loading && !days.length && <ActivityIndicator color="#fff" style={{ marginTop: 40 }} />}
          {(tab === 'today' || tab === '10day') && <AlertBanner alerts={alerts} place={place} />}
          {day && tab === 'today' && <DailyView days={days} dayIdx={dayIdx} setDayIdx={setDayIdx} hours={hours} hourlyFrom={hourlyFrom} models={omStatus.ok} unit={unit} hasScore={hasScore} onScore={() => { setSbOpen(true); setTab('sources'); }} />}
          {tab === '10day' && days.map((d, i) => (
            <TenDayRow key={d.date} d={d} i={i} days={days} onPress={() => { setDayIdx(i); setTab('today'); }} />
          ))}
          {tab === 'sources' && (
            <>
              <ScoreboardCard tr={tr} loading={sbLoading} open={sbOpen} setOpen={setSbOpen} />
              <SourcesView days={days} unit={unit} />
              <VerificationCard v={verif} loading={verifLoading} unit={unit} on={weightOn} setOn={setWeightOn} />
            </>
          )}
          <AttributionFooter />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function VerificationCard({ v, loading, unit, on, setOn }: { v: Verification | null; loading: boolean; unit: 'F' | 'C'; on: boolean; setOn: (b: boolean) => void }) {
  const worst = v ? Math.max(...v.scores.map((x) => x.mae)) : 1;
  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[s.h2, { flex: 1 }]}>Model accuracy (last {v?.days ?? 7} days)</Text>
        {v && (
          <Pressable onPress={() => setOn(!on)} style={[s.pill, on && { backgroundColor: C.accent, borderColor: C.accent }]}>
            <Text style={[s.small, { color: '#fff', fontWeight: '600' }]}>{on ? 'Weighting on' : 'Weighting off'}</Text>
          </Pressable>
        )}
      </View>
      {loading && !v && <ActivityIndicator color="#fff" />}
      {!loading && !v && (
        <Text style={s.dim}>
          {previousRunsAllowed()
            ? 'Not enough recent data to score the models here.'
            : 'Not enough forecasts saved on this device to score the models here yet (needs about 3 days of checking the weather here). Until then all sources count equally.'}
        </Text>
      )}
      {v && (
        <>
          <Text style={[s.dim, { marginBottom: 6 }]}>
            Average error of each model's next-day hourly temperature forecast vs {v.truth}. {on ? 'More accurate models count more in the consensus.' : 'All sources count equally.'}
          </Text>
          {v.scores.map((x, i) => (
            <View key={x.id} style={s.srcRow}>
              <Text style={[s.text, { width: 110 }]}>{i === 0 ? '🏆 ' : ''}{x.name}</Text>
              <View style={[s.track, { marginHorizontal: 8 }]}>
                <View style={{ width: `${(x.mae / worst) * 100}%`, height: '100%', backgroundColor: i === 0 ? CONF.high : C.accent, borderRadius: 4 }} />
              </View>
              <Text style={[s.small, { width: 64, textAlign: 'right' }]}>±{x.mae.toFixed(1)}°{unit}</Text>
              <Text style={[s.small, { width: 56, textAlign: 'right', color: C.dim }]}>{x.bias >= 0 ? '+' : ''}{x.bias.toFixed(1)} bias</Text>
              <Text style={[s.small, { width: 44, textAlign: 'right', color: on ? '#fff' : C.dim }]}>×{v.weights[x.id].toFixed(2)}</Text>
            </View>
          ))}
          <Text style={[s.small, { color: C.dim, marginTop: 6 }]}>Sources without a track record (NWS, MET Norway, keyed APIs) get an average weight of ×1.00.</Text>
        </>
      )}
    </View>
  );
}

const PCOL = { hit: CONF.high, miss: CONF.low, fa: CONF.medium, dry: '#334155' };

function ScoreboardCard({ tr, loading, open, setOpen }: { tr: TrackRecord | null; loading: boolean; open: boolean; setOpen: (b: boolean) => void }) {
  const [win, setWin] = useState<10 | 30>(10);
  const sb = tr?.sb ?? null;
  const building = !!tr && !sb && tr.basis === 'device' ? tr.progress : null;
  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={[s.card, { flexDirection: 'row', alignItems: 'center' }]}>
        <Text style={[s.h2, { flex: 1, marginBottom: 0 }]}>Our track record here</Text>
        {building && <Text style={[s.small, { color: C.dim, marginRight: 8 }]}>Building · {building.graded}/{building.need} days</Text>}
        <Text style={[s.small, { color: '#a5c8ff' }]}>Details ›</Text>
      </Pressable>
    );
  }
  if (!sb) {
    return (
      <View style={s.card}>
        <Text style={s.h2}>Our track record here</Text>
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : building ? (
          <>
            <Text style={[s.text, { fontWeight: '700' }]}>{buildingLine(building)}</Text>
            <View style={{ height: 8, backgroundColor: C.line, borderRadius: 4, marginVertical: 8 }}>
              <View style={{ width: `${Math.min(100, (building.graded / building.need) * 100)}%`, height: '100%', backgroundColor: C.accent, borderRadius: 4 }} />
            </View>
            <Text style={[s.dim, { lineHeight: 18 }]}>
              Each time you check the weather here, SkyCast saves its forecast for tomorrow and 3 days out on this device. Once a day is over
              it's graded against what actually happened. Grades show up after {building.need} graded days; days nobody checked are skipped.
              {building.pending > 0 ? ` ${building.pending} saved forecast${building.pending === 1 ? ' is' : 's are'} waiting for ${building.pending === 1 ? 'its day' : 'their days'}.` : ''}
              {building.checked ? '' : " Couldn't reach the observation feed just now, so the count may be behind."}
            </Text>
          </>
        ) : (
          <Text style={s.dim}>Not enough past data to grade the forecast here yet.</Text>
        )}
      </View>
    );
  }
  const st: WindowStats = win === 10 ? sb.w10 : sb.w30;
  const u = `°${sb.unit}`;
  const f1 = (x: number) => (isNaN(x) ? '—' : x.toFixed(1));
  const rows = sb.rows.slice(-win);
  const p = st.precip;
  const pn = p.hits + p.misses + p.falseAlarms + p.correctDry;
  const rough = sb.unit === 'F' ? 4 : 2;
  const headline =
    st.lead1.n < 7
      ? 'Not enough scored days yet.'
      : st.lead1.maeHi >= rough
        ? `Rough stretch: highs off ${Math.round(st.lead1.maeHi)}${u} on average.`
        : `Highs within ${sb.tol}${u} on ${st.lead1.within} of ${st.lead1.n} days.`;
  const bias = st.lead1.biasHi;
  const sg = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}${u}`;
  // chart scale: forecast vs observed high
  const vals = rows.flatMap((x) => [x.obsHi, x.fc[1]?.hi]).filter((x): x is number => x != null);
  const vmin = Math.min(...vals), vmax = Math.max(...vals);
  const span = Math.max(1, vmax - vmin);
  const CH = 110;
  const y = (v: number) => CH - ((v - vmin) / span) * (CH - 10) - 5;
  const LeadRow = ({ label, l }: { label: string; l: WindowStats['lead1'] }) => (
    <View style={s.srcRow}>
      <Text style={[s.text, { width: 92 }]}>{label}</Text>
      <Text style={[s.small, { flex: 1 }]}>
        Highs within {sb.tol}{u}: <Text style={{ fontWeight: '700' }}>{l.within}/{l.n}</Text>
      </Text>
      <Text style={[s.small, { width: 74, textAlign: 'right' }]}>high ±{f1(l.maeHi)}</Text>
      <Text style={[s.small, { width: 70, textAlign: 'right', color: C.dim }]}>low ±{f1(l.maeLo)}</Text>
    </View>
  );
  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1 }} accessibilityRole="button">
          <Text style={s.h2}>Our track record here ˅</Text>
        </Pressable>
        {([10, 30] as const).map((n) => (
          <Pressable key={n} onPress={() => setWin(n)} style={[s.pill, { marginLeft: 6, paddingVertical: 4 }, win === n && { backgroundColor: C.accent, borderColor: C.accent }]}>
            <Text style={[s.small, { color: '#fff', fontWeight: '600' }]}>{n} days</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.text, { fontWeight: '700', marginTop: 4 }]}>{headline}</Text>
      <Text style={[s.dim, { marginTop: 4, marginBottom: 6 }]}>
        {tr?.basis === 'device'
          ? `Grades the blended forecast SkyCast saved on this device 1 and 3 days ahead (from each model's forecast at the time) against ${sb.truth}, over ${sb.rows.length} graded day${sb.rows.length === 1 ? '' : 's'}${tr.progress.since ? ` since ${new Date(tr.progress.since + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}.`
          : `Grades the blended forecast SkyCast showed (rebuilt from each model's run 1 and 3 days ahead) against ${sb.truth}.`}
        {Math.abs(bias) >= 1 ? ` Our highs have run about ${Math.abs(bias).toFixed(1)}${u} ${bias < 0 ? 'cool' : 'warm'}.` : ''}
      </Text>
      {sb.cal && (
        <Text style={[s.dim, { marginBottom: 6 }]}>
          Peak correction: hourly model temps miss the true afternoon high and overnight low, so we nudge highs {sg(sb.cal.lead1.hi)} and lows{' '}
          {sg(sb.cal.lead1.lo)} here, learned from the last {sb.cal.days} days. Uncorrected, highs ran {Math.abs(st.lead1.biasHiRaw).toFixed(1)}
          {u} {st.lead1.biasHiRaw < 0 ? 'cool' : 'warm'} and landed within {sb.tol}
          {u} on {st.lead1.withinRaw} of {st.lead1.n} days; the grades above include the correction.
        </Text>
      )}
      <LeadRow label="1 day out" l={st.lead1} />
      <LeadRow label="3 days out" l={st.lead3} />
      <View style={s.srcRow}>
        <Text style={[s.text, { width: 92 }]}>Rain call</Text>
        <Text style={[s.small, { flex: 1 }]}>
          {pn === 0
            ? 'No rain gauge data at this station.'
            : `Right on ${p.hits + p.correctDry} of ${pn} days · ${p.hits} caught, ${p.misses} missed, ${p.falseAlarms} false alarm${p.falseAlarms === 1 ? '' : 's'}`}
        </Text>
      </View>
      {st.bestModel && (
        <View style={[s.srcRow, { borderBottomWidth: 0 }]}>
          <Text style={[s.text, { width: 92 }]}>vs models</Text>
          <Text style={[s.small, { flex: 1 }]}>
            Consensus ±{f1(st.lead1.maeHi)}{u} vs best single model ±{f1(st.bestModel.maeHi)}{u} ({st.bestModel.name})
          </Text>
        </View>
      )}
      <Text style={[s.small, { color: C.dim, marginTop: 10 }]}>Forecast high 1 day out (blue) vs actual (white)</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingTop: 6 }}>
        {rows.map((x) => {
          const f = x.fc[1]?.hi;
          const o = x.obsHi;
          const ok = f != null && o != null && Math.abs(f - o) <= sb.tol;
          const ws = x.fc[1]?.wetShare;
          const said = ws != null && ws >= 0.4;
          const pc = x.obsWet == null || ws == null ? null : said && x.obsWet ? PCOL.hit : x.obsWet ? PCOL.miss : said ? PCOL.fa : PCOL.dry;
          return (
            <View key={x.date} style={{ width: win === 10 ? 30 : 22, alignItems: 'center' }}>
              <View style={{ height: CH, width: '100%' }}>
                {f != null && o != null && (
                  <View style={{ position: 'absolute', left: '50%', marginLeft: -1, width: 2, top: Math.min(y(f), y(o)) + 3, height: Math.abs(y(f) - y(o)), backgroundColor: ok ? CONF.high : CONF.low, opacity: 0.7 }} />
                )}
                {o != null && <View style={[s.dot, { position: 'absolute', left: '50%', marginLeft: -4, top: y(o) - 1, backgroundColor: '#fff' }]} />}
                {f != null && <View style={[s.dot, { position: 'absolute', left: '50%', marginLeft: -4, top: y(f) - 1, backgroundColor: C.accent }]} />}
              </View>
              <View style={{ width: 10, height: 6, borderRadius: 2, marginTop: 4, backgroundColor: pc ?? 'transparent' }} />
              <Text style={[s.small, { color: C.dim, fontSize: 10, marginTop: 2 }]}>{+x.date.slice(8)}</Text>
            </View>
          );
        })}
      </ScrollView>
      {pn > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
          {[['caught rain', PCOL.hit], ['missed rain', PCOL.miss], ['false alarm', PCOL.fa], ['dry, called dry', PCOL.dry]].map(([t, c]) => (
            <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <View style={{ width: 10, height: 6, borderRadius: 2, backgroundColor: c }} />
              <Text style={[s.small, { color: C.dim, fontSize: 11 }]}>{t}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function ConfBadge({ d }: { d: ConsensusDay }) {
  return (
    <View style={[s.badge, { borderColor: CONF[d.confidence] }]}>
      <View style={[s.dot, { backgroundColor: CONF[d.confidence] }]} />
      <Text style={[s.small, { color: CONF[d.confidence] }]}>{d.confidence === 'n/a' ? 'one source' : `${d.confidence} confidence`}</Text>
    </View>
  );
}

// The hour-by-hour caption, honest about how many sources are behind it.
function hourlyCaption(models: boolean, from: string[], multi: boolean): string {
  if (!multi) return from.length === 1 ? `From ${from[0]}, the only source with hourly data for this day right now.` : 'From the one source with hourly data for this day.';
  return models ? 'Median of models; small text is the model range.' : `Middle of ${from.join(' and ')} each hour; small text is their range.`;
}

function DailyView({ days, dayIdx, setDayIdx, hours, hourlyFrom, models, unit, hasScore, onScore }: { days: ConsensusDay[]; dayIdx: number; setDayIdx: (i: number) => void; hours: ReturnType<typeof consensusHourly>; hourlyFrom: string[]; models: boolean; unit: 'F' | 'C'; hasScore: boolean; onScore: () => void }) {
  const d = days[dayIdx];
  const multi = hours.some((h) => h.n > 1);
  const w = wx(d.code);
  const now = new Date();
  const curHour = dayIdx === 0 ? hours.find((h) => new Date(h.time).getHours() === now.getHours()) : undefined;
  const pmax = Math.max(1, ...hours.map((h) => h.pop ?? 0));
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {days.map((x, i) => (
          <Pressable key={x.date} onPress={() => setDayIdx(i)} style={[s.chip, i === dayIdx && s.chipOn]}>
            <Text style={[s.small, { color: i === dayIdx ? '#fff' : C.dim }]}>{dayName(x.date, i)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.card}>
        <Text style={s.big}>{w.icon} {curHour ? `${r(curHour.temp)}°` : `${r(d.hi)}°`}</Text>
        <Text style={s.text}>{w.label} · H {r(d.hi)}° L {r(d.lo)}° · {r(d.pop)}% precip</Text>
        {dayIdx === 0 && hasScore && (
          <Pressable onPress={onScore} accessibilityRole="button" style={{ marginTop: 4 }}>
            <Text style={[s.small, { color: '#a5c8ff' }]}>🎯 Track record · Details ›</Text>
          </Pressable>
        )}
        <Text style={s.dim}>Wind up to {r(d.wind)} {unit === 'F' ? 'mph' : 'km/h'} · precip total {d.precip == null ? '—' : d.precip.toFixed(2)} {unit === 'F' ? 'in' : 'mm'}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <ConfBadge d={d} />
          <Text style={s.dim}>{agreementSummary(d, unit)}</Text>
        </View>
        {d.text && <Text style={[s.text, { marginTop: 10, lineHeight: 20 }]}>NWS: {d.text}</Text>}
      </View>

      {hours.length > 0 && (
        <View style={s.card}>
          <Text style={s.h2}>Hour by hour</Text>
          <Text style={s.dim}>{hourlyCaption(models, hourlyFrom, multi)}</Text>
          <HourlyNote d={d} hours={hours} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingTop: 10 }}>
            {hours.map((h) => (
              <View key={h.time} style={s.hour}>
                <Text style={s.small}>{hourName(h.time)}</Text>
                <Text style={{ fontSize: 20 }}>{wx(h.code).icon}</Text>
                <Text style={s.text}>{r(h.temp)}°</Text>
                <Text style={[s.small, { color: C.dim }]}>{h.n > 1 ? `${r(h.tMin)}–${r(h.tMax)}` : ' '}</Text>
                <View style={{ height: 40, width: 10, justifyContent: 'flex-end', backgroundColor: C.line, borderRadius: 3 }}>
                  <View style={{ height: `${((h.pop ?? 0) / pmax) * 100}%`, backgroundColor: C.wet, borderRadius: 3 }} />
                </View>
                <Text style={[s.small, { color: C.wet }]}>{r(h.pop)}%</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      )}
      <SourceTable d={d} />
    </>
  );
}

function TenDayRow({ d, i, days, onPress }: { d: ConsensusDay; i: number; days: ConsensusDay[]; onPress: () => void }) {
  const lo = Math.min(...days.map((x) => x.lo ?? Infinity));
  const hi = Math.max(...days.map((x) => x.hi ?? -Infinity));
  const span = Math.max(1, hi - lo);
  const left = (((d.lo ?? lo) - lo) / span) * 100;
  const width = Math.max(4, (((d.hi ?? hi) - (d.lo ?? lo)) / span) * 100);
  // model spread of the high, drawn as a faint band
  const sl = d.hiSpread ? ((d.hiSpread.min - lo) / span) * 100 : 0;
  const sw = d.hiSpread ? Math.max(1, ((d.hiSpread.max - d.hiSpread.min) / span) * 100) : 0;
  return (
    <Pressable onPress={onPress} style={[s.card, s.row10]}>
      <View style={{ width: 70 }}>
        <Text style={s.text}>{i === 0 ? 'Today' : new Date(d.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</Text>
        <View style={[s.dot, { backgroundColor: CONF[d.confidence], marginTop: 6 }]} />
      </View>
      <Text style={{ fontSize: 22, width: 34 }}>{wx(d.code).icon}</Text>
      <Text style={[s.small, { width: 40, color: C.wet }]}>{(d.pop ?? 0) >= 10 ? `${r(d.pop)}%` : ''}</Text>
      <Text style={[s.dim, { width: 32, textAlign: 'right' }]}>{r(d.lo)}°</Text>
      <View style={s.track}>
        <View style={{ position: 'absolute', left: `${left}%`, width: `${width}%`, top: 0, bottom: 0, backgroundColor: C.accent, borderRadius: 4 }} />
        {d.hiSpread && <View style={{ position: 'absolute', left: `${sl}%`, width: `${sw}%`, top: -3, bottom: -3, backgroundColor: 'rgba(250,204,21,0.45)', borderRadius: 4 }} />}
      </View>
      <Text style={[s.text, { width: 34 }]}>{r(d.hi)}°</Text>
    </Pressable>
  );
}

function SourcesView({ days, unit }: { days: ConsensusDay[]; unit: 'F' | 'C' }) {
  const names = Array.from(new Set(days.flatMap((d) => d.perSource.map((p) => p.name))));
  return (
    <>
      <View style={s.card}>
        <Text style={s.h2}>How the forecast is built</Text>
        <Text style={[s.text, { lineHeight: 20 }]}>
          SkyCast pulls {names.length} independent sources ({names.join(', ')}). Highs/lows use the median, precip chance is the average,
          and the condition is a majority vote. Confidence is based on how far apart the models' highs are and whether they agree on precip.
          The yellow band on the 10-day bars is the spread of model highs. Radar is NEXRAD (IEM) in the US, RainViewer elsewhere.
        </Text>
        {OPTIONAL_SOURCES.filter((o) => !o.enabled).length > 0 && (
          <Text style={[s.small, { color: C.dim, marginTop: 8 }]}>
            Optional sources off (no API key): {OPTIONAL_SOURCES.filter((o) => !o.enabled).map((o) => `${o.name} (${o.env})`).join(', ')}.
          </Text>
        )}
      </View>
      <View style={s.card}>
        <Text style={s.h2}>Model highs by day (°{unit})</Text>
        <ModelHighsNote days={days} />
        <ScrollView horizontal>
          <View>
            <View style={s.srcRow}>
              <Text style={[s.small, { width: 110 }]}> </Text>
              {days.map((d, i) => <Text key={d.date} style={[s.small, { width: 52, color: C.dim }]}>{i === 0 ? 'Today' : new Date(d.date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short' })}</Text>)}
            </View>
            {names.map((n) => (
              <View key={n} style={s.srcRow}>
                <Text style={[s.small, { width: 110, color: C.text }]}>{n}</Text>
                {days.map((d) => <Text key={d.date} style={[s.small, { width: 52, color: C.text }]}>{r(d.perSource.find((p) => p.name === n)?.hi)}</Text>)}
              </View>
            ))}
            <View style={[s.srcRow, { borderBottomWidth: 0 }]}>
              <Text style={[s.small, { width: 110, color: '#fff', fontWeight: '700' }]}>Spread</Text>
              {days.map((d) => (
                <Text key={d.date} style={[s.small, { width: 52, color: CONF[d.confidence], fontWeight: '700' }]}>
                  {d.hiSpread ? `±${Math.round((d.hiSpread.max - d.hiSpread.min) / 2)}` : '—'}
                </Text>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>
    </>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12 },
  place: { color: C.text, fontSize: 26, fontWeight: '700' },
  text: { color: C.text, fontSize: 15 },
  dim: { color: C.dim, fontSize: 13 },
  small: { color: C.text, fontSize: 12 },
  big: { color: '#fff', fontSize: 56, fontWeight: '200' },
  h2: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 6 },
  pill: { borderWidth: 1, borderColor: C.line, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { color: C.text, fontWeight: '600' },
  search: { marginHorizontal: 16, marginTop: 10, backgroundColor: C.card, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  results: { marginHorizontal: 16, backgroundColor: C.card, borderRadius: 10, marginTop: 4 },
  resultRow: { padding: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  tabs: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, backgroundColor: C.card, borderRadius: 10, padding: 3 },
  tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8 },
  tabOn: { backgroundColor: C.accent },
  tabText: { color: C.dim, fontWeight: '600' },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: C.card },
  chipOn: { backgroundColor: C.accent },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hour: { alignItems: 'center', width: 52, gap: 3 },
  srcRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  row10: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12 },
  track: { flex: 1, height: 8, backgroundColor: C.line, borderRadius: 4, marginHorizontal: 6 },
  notice: { color: C.text, fontSize: 13, lineHeight: 18, backgroundColor: C.card, borderRadius: 10, padding: 10, borderLeftWidth: 3, borderLeftColor: CONF.medium },
});
