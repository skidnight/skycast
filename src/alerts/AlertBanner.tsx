// Compact NWS alert banner shown above the forecast, with a tap-to-open detail sheet.
// Free tier, works on iOS, Android and web. Renders nothing when there are no alerts for the
// place on screen (including outside the US or when the NWS request failed).
import { useEffect, useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Place } from '../sources';
import { alertPlaceKey, isSevere, SEVERITY_COLOR, type NwsAlert } from './nws';
import { markAlertsSeen } from './store';

const C = { bg: '#0b1220', card: '#131c2e', line: '#22304a', text: '#e5edf7', dim: '#8ea0bb' };

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
const shortWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : null);
// NWS text is hard-wrapped at ~70 columns: join wrapped lines, keep paragraph breaks.
const unwrap = (s: string) => s.replace(/\r/g, '').replace(/([^\n])\n(?!\n)/g, '$1 ').replace(/\n{3,}/g, '\n\n').trim();
// "#dc2626" -> translucent tint for the banner background
const tint = (hex: string) => `${hex}2e`;

export default function AlertBanner({ alerts, place }: { alerts: NwsAlert[]; place: Place }) {
  const [open, setOpen] = useState(false);
  const key = alertPlaceKey(place);
  // ignore a late response for a place the user already switched away from
  const list = useMemo(() => alerts.filter((a) => a.placeKey === key), [alerts, key]);
  const severeIds = list.filter(isSevere).map((a) => a.id).join('|');

  // The user has these on screen, so the background check shouldn't notify about them again.
  useEffect(() => {
    if (Platform.OS === 'web' || !severeIds) return;
    markAlertsSeen(list.filter(isSevere)).catch(() => {});
  }, [severeIds]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list.length) return null;
  const top = list[0];
  const c = SEVERITY_COLOR[top.severity] ?? SEVERITY_COLOR.Unknown;
  const until = shortWhen(top.ends ?? top.expires);
  const more = list.length - 1;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${top.event}${more ? ` and ${more} more alert${more === 1 ? '' : 's'}` : ''}. Show details`}
        style={[st.banner, { borderLeftColor: c, backgroundColor: tint(c) }]}
      >
        <Text style={st.icon}>⚠️</Text>
        <View style={{ flex: 1 }}>
          <Text style={st.event} numberOfLines={1}>
            {top.event}
          </Text>
          <Text style={st.sub} numberOfLines={1}>
            {[until && `Until ${until}`, top.sender].filter(Boolean).join(' · ')}
          </Text>
        </View>
        {more > 0 && <Text style={st.more}>+{more}</Text>}
        <Text style={[st.sev, { color: c }]}>{top.severity.toUpperCase()}</Text>
        <Text style={st.chev}>›</Text>
      </Pressable>
      <AlertDetail visible={open} alerts={list} onClose={() => setOpen(false)} />
    </>
  );
}

function AlertDetail({ visible, alerts, onClose }: { visible: boolean; alerts: NwsAlert[]; onClose: () => void }) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined} onRequestClose={onClose}>
      <SafeAreaView style={st.sheet} edges={Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom']}>
        <View style={st.sheetHead}>
          <Text style={st.h1}>{alerts.length === 1 ? 'Weather alert' : `${alerts.length} weather alerts`}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" style={st.done}>
            <Text style={st.doneText}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {alerts.map((a) => {
            const c = SEVERITY_COLOR[a.severity] ?? SEVERITY_COLOR.Unknown;
            const start = when(a.onset ?? a.effective);
            const end = when(a.ends ?? a.expires);
            return (
              <View key={a.id} style={[st.card, { borderLeftColor: c }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[st.event, { flex: 1, fontSize: 18 }]}>{a.event}</Text>
                  <Text style={[st.sev, { color: c }]}>{a.severity.toUpperCase()}</Text>
                </View>
                <Text style={[st.text, { marginTop: 6, fontWeight: '600' }]}>{a.headline}</Text>
                {(start || end) && (
                  <Text style={[st.dim, { marginTop: 6 }]}>
                    {start ? `From ${start}` : ''}
                    {start && end ? '  →  ' : ''}
                    {end ? `until ${end}` : ''}
                  </Text>
                )}
                {!!a.areas && <Text style={[st.dim, { marginTop: 4 }]}>Areas: {a.areas}</Text>}
                {!!a.description && <Text style={[st.text, { marginTop: 10 }]}>{unwrap(a.description)}</Text>}
                {a.instruction && (
                  <>
                    <Text style={[st.label, { marginTop: 12 }]}>What to do</Text>
                    <Text style={[st.text, { marginTop: 2, fontWeight: '600' }]}>{unwrap(a.instruction)}</Text>
                  </>
                )}
                <Text style={[st.dim, { marginTop: 10 }]}>Issued by {a.sender}</Text>
              </View>
            );
          })}
          <Text style={[st.dim, { textAlign: 'center', marginBottom: 8 }]}>
            Source: National Weather Service (weather.gov). In an emergency, follow instructions from local officials.
          </Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const st = StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderLeftWidth: 4, paddingVertical: 10, paddingHorizontal: 12 },
  icon: { fontSize: 18 },
  event: { color: '#fff', fontSize: 15, fontWeight: '700' },
  sub: { color: C.text, fontSize: 12, marginTop: 2, opacity: 0.85 },
  more: { color: '#fff', fontSize: 12, fontWeight: '700', backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  sev: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  chev: { color: C.dim, fontSize: 22, marginLeft: -2 },
  sheet: { flex: 1, backgroundColor: C.bg },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.line },
  h1: { color: '#fff', fontSize: 20, fontWeight: '700', flex: 1 },
  done: { paddingHorizontal: 12, paddingVertical: 6 },
  doneText: { color: '#60a5fa', fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, borderLeftWidth: 4 },
  text: { color: C.text, fontSize: 15, lineHeight: 21 },
  dim: { color: C.dim, fontSize: 13, lineHeight: 18 },
  label: { color: '#fff', fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
});
