import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { fetchAll, searchPlaces, type Place, type SourceForecast } from './src/sources';
import { agreementSummary, consensusDaily, consensusHourly, type ConsensusDay } from './src/consensus';
import { wx } from './src/weatherCodes';
import Radar from './src/Radar';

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
  const [place, setPlace] = useState<Place>(DEFAULT);
  const [unit, setUnit] = useState<'F' | 'C'>('F');
  const [sources, setSources] = useState<SourceForecast[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('today');
  const [dayIdx, setDayIdx] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      setSources(await fetchAll(place, { temp: unit }));
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, [place, unit]);
  useEffect(() => void load(), [load]);

  // try device location once
  useEffect(() => {
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return;
        const pos = await Location.getCurrentPositionAsync({});
        setPlace({ name: 'Current location', lat: pos.coords.latitude, lon: pos.coords.longitude });
      } catch {}
    })();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => searchPlaces(query).then(setResults).catch(() => setResults([])), 300);
    return () => clearTimeout(t);
  }, [query]);

  const days = useMemo(() => consensusDaily(sources, unit), [sources, unit]);
  const day = days[dayIdx];
  const hours = useMemo(() => (day ? consensusHourly(sources, day.date) : []), [sources, day]);

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="light" />
      <View style={s.header}>
        <View style={{ flex: 1 }}>
          <Text style={s.place}>{place.name}</Text>
          <Text style={s.dim}>{[place.admin1, place.country].filter(Boolean).join(', ') || `${place.lat.toFixed(2)}, ${place.lon.toFixed(2)}`}</Text>
        </View>
        <Pressable onPress={() => setUnit(unit === 'F' ? 'C' : 'F')} style={s.pill}>
          <Text style={s.pillText}>°{unit}</Text>
        </Pressable>
      </View>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search a city…" placeholderTextColor={C.dim} style={s.search} />
      {results.length > 0 && (
        <View style={s.results}>
          {results.map((p) => (
            <Pressable key={`${p.lat},${p.lon}`} style={s.resultRow} onPress={() => { setPlace(p); setQuery(''); setResults([]); setDayIdx(0); }}>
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
        <View style={{ flex: 1, padding: 12 }}>
          <Radar lat={place.lat} lon={place.lon} height={520} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#fff" />}>
          {err && <Text style={{ color: CONF.low }}>Couldn't load: {err}</Text>}
          {loading && !days.length && <ActivityIndicator color="#fff" style={{ marginTop: 40 }} />}
          {day && tab === 'today' && <DailyView days={days} dayIdx={dayIdx} setDayIdx={setDayIdx} hours={hours} unit={unit} />}
          {tab === '10day' && days.map((d, i) => (
            <TenDayRow key={d.date} d={d} i={i} days={days} onPress={() => { setDayIdx(i); setTab('today'); }} />
          ))}
          {tab === 'sources' && <SourcesView days={days} unit={unit} />}
        </ScrollView>
      )}
    </SafeAreaView>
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

function DailyView({ days, dayIdx, setDayIdx, hours, unit }: { days: ConsensusDay[]; dayIdx: number; setDayIdx: (i: number) => void; hours: ReturnType<typeof consensusHourly>; unit: 'F' | 'C' }) {
  const d = days[dayIdx];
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
          <Text style={s.dim}>Median of models; small text is the model range.</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingTop: 10 }}>
            {hours.map((h) => (
              <View key={h.time} style={s.hour}>
                <Text style={s.small}>{hourName(h.time)}</Text>
                <Text style={{ fontSize: 20 }}>{wx(h.code).icon}</Text>
                <Text style={s.text}>{r(h.temp)}°</Text>
                <Text style={[s.small, { color: C.dim }]}>{r(h.tMin)}–{r(h.tMax)}</Text>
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

function SourceTable({ d }: { d: ConsensusDay }) {
  return (
    <View style={s.card}>
      <Text style={s.h2}>What each source says</Text>
      {d.perSource.map((p) => (
        <View key={p.id} style={s.srcRow}>
          <Text style={[s.text, { flex: 1.6 }]}>{p.name}</Text>
          <Text style={{ flex: 0.5, fontSize: 16 }}>{wx(p.code).icon}</Text>
          <Text style={[s.text, { flex: 1 }]}>{r(p.hi)}° / {r(p.lo)}°</Text>
          <Text style={[s.text, { flex: 0.7, color: C.wet, textAlign: 'right' }]}>{r(p.pop)}%</Text>
        </View>
      ))}
      <View style={[s.srcRow, { borderBottomWidth: 0 }]}>
        <Text style={[s.text, { flex: 1.6, fontWeight: '700' }]}>Consensus</Text>
        <Text style={{ flex: 0.5, fontSize: 16 }}>{wx(d.code).icon}</Text>
        <Text style={[s.text, { flex: 1, fontWeight: '700' }]}>{r(d.hi)}° / {r(d.lo)}°</Text>
        <Text style={[s.text, { flex: 0.7, color: C.wet, textAlign: 'right', fontWeight: '700' }]}>{r(d.pop)}%</Text>
      </View>
    </View>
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
          The yellow band on the 10-day bars is the spread of model highs. Radar is live from RainViewer.
        </Text>
      </View>
      <View style={s.card}>
        <Text style={s.h2}>Model highs by day (°{unit})</Text>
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
});
