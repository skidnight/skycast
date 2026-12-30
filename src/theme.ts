// Shared colors + text styles for components that live outside App.tsx. Mirrors the palette and the
// base styles defined in App.tsx so new screens match the existing look.
import { StyleSheet } from 'react-native';

export const C = { bg: '#0b1220', card: '#131c2e', line: '#22304a', text: '#e5edf7', dim: '#8ea0bb', accent: '#3b82f6', wet: '#38bdf8', link: '#a5c8ff' };

export const t = StyleSheet.create({
  text: { color: C.text, fontSize: 15 },
  dim: { color: C.dim, fontSize: 13 },
  small: { color: C.text, fontSize: 12 },
  h2: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 6 },
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14 },
  pill: { borderWidth: 1, borderColor: C.line, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  srcRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
});

export const r = (x: number | null | undefined) => (x == null ? '—' : String(Math.round(x)));
