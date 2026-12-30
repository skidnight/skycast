// "What each source says" table plus the small notes that keep the screen's numbers reconciled:
// rows show exactly the values the consensus is computed from (peak-corrected where it applies, marked
// with *), raw model output is one tap away, and the hourly strip explains when it differs from the daily
// high/low.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ConsensusDay, ConsensusHour } from './consensus';
import { hourlyNote, peakCorrection, signedDeg } from './reconcile';
import { C, r, t } from './theme';
import { wx } from './weatherCodes';

const corrText = (c: { hi: number; lo: number }) => [c.hi ? `${signedDeg(c.hi)} on highs` : '', c.lo ? `${signedDeg(c.lo)} on lows` : ''].filter(Boolean).join(', ');

export default function SourceTable({ d }: { d: ConsensusDay }) {
  const [raw, setRaw] = useState(false);
  const corr = peakCorrection(d);
  return (
    <View style={t.card}>
      <Text style={t.h2}>What each source says</Text>
      {d.perSource.map((p) => (
        <View key={p.id} style={[t.srcRow, { flexWrap: 'wrap' }]}>
          <Text style={[t.text, { flex: 1.6 }]}>{p.name}</Text>
          <Text style={{ flex: 0.5, fontSize: 16 }}>{wx(p.code).icon}</Text>
          <Text style={[t.text, { flex: 1 }]}>
            {r(p.hi)}° / {r(p.lo)}°{p.adj ? <Text style={{ color: C.dim }}>*</Text> : null}
          </Text>
          <Text style={[t.text, { flex: 0.7, color: C.wet, textAlign: 'right' }]}>{r(p.pop)}%</Text>
          {raw && p.adj && (
            <Text style={[t.small, { width: '100%', color: C.dim, marginTop: 2 }]}>
              model raw {r(p.rawHi)}° / {r(p.rawLo)}°
            </Text>
          )}
        </View>
      ))}
      <View style={[t.srcRow, { borderBottomWidth: 0 }]}>
        <Text style={[t.text, { flex: 1.6, fontWeight: '700' }]}>Consensus</Text>
        <Text style={{ flex: 0.5, fontSize: 16 }}>{wx(d.code).icon}</Text>
        <Text style={[t.text, { flex: 1, fontWeight: '700' }]}>{r(d.hi)}° / {r(d.lo)}°</Text>
        <Text style={[t.text, { flex: 0.7, color: C.wet, textAlign: 'right', fontWeight: '700' }]}>{r(d.pop)}%</Text>
      </View>
      {corr && (
        <Pressable onPress={() => setRaw(!raw)} accessibilityRole="button" style={{ marginTop: 4 }}>
          <Text style={[t.small, { color: C.dim, lineHeight: 17 }]}>
            * Peak-corrected ({corrText(corr)}): hourly models miss the true afternoon high and overnight low, so SkyCast adds the average
            miss from its track record here (see Details). The consensus is built from these corrected numbers.{' '}
            <Text style={{ color: C.link }}>{raw ? 'Hide raw model numbers' : 'Show raw model numbers'} ›</Text>
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// Caption under the hour-by-hour strip when its peak/trough differs from the daily high/low.
export function HourlyNote({ d, hours }: { d: ConsensusDay; hours: ConsensusHour[] }) {
  const note = hourlyNote(d, hours);
  return note ? <Text style={[t.small, { color: C.dim, marginTop: 4, lineHeight: 17 }]}>{note}</Text> : null;
}

// Note for the Sources tab "Model highs by day" table, whose numbers include the same correction.
export function ModelHighsNote({ days }: { days: ConsensusDay[] }) {
  const hiCorr = (d: ConsensusDay) => (peakCorrection(d)?.hi ? peakCorrection(d) : null);
  const first = days.map(hiCorr).find(Boolean);
  if (!first) return null;
  const later = days.slice(2).map(hiCorr).find(Boolean);
  const txt = later && later.hi !== first.hi ? `${signedDeg(first.hi)} today/tomorrow, ${signedDeg(later.hi)} after` : signedDeg(first.hi);
  return (
    <Text style={[t.small, { color: C.dim, marginBottom: 4 }]}>
      Hourly-built models include the peak correction ({txt}), the same numbers the consensus uses.
    </Text>
  );
}
