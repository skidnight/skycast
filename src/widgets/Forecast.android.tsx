// Android home screen widget (Jetpack Compose via Expo UI). Same props as iOS.
// Android widgets only support a subset of components/modifiers and no timelines,
// so this is a single snapshot (rewritten on app load and background refresh): Box/Column/Row/Text/Spacer + background/padding/size.
import { Column, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, fillMaxWidth, paddingAll, size } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';
import { EMPTY_WIDGET, type ForecastWidgetProps } from './types';

const ForecastWidget = (props: ForecastWidgetProps) => {
  'widget';
  const CONF: Record<string, string> = { high: '#22c55e', medium: '#eab308', low: '#ef4444', 'n/a': '#64748b' };
  const r = (x?: number | null) => (x == null ? '—' : String(Math.round(x)));
  const today = props.days[0];
  const dot = (c: string) => (props.stale ? '#64748b' : CONF[c]);
  return (
    <Column modifiers={[fillMaxSize(), background('#0b1220'), cornerRadius(16), paddingAll(12)]}>
      <Text color="#e5edf7" maxLines={1} style={{ fontSize: 13, fontWeight: 'bold' }}>{props.place}</Text>
      <Row verticalAlignment="center">
        <Text color="#ffffff" style={{ fontSize: 32 }}>{`${r(props.temp)}° `}</Text>
        <Text style={{ fontSize: 22 }}>{props.icon}</Text>
      </Row>
      {today ? (
        <Row verticalAlignment="center">
          <Text color="#e5edf7" style={{ fontSize: 12 }}>{`H ${r(today.hi)}° L ${r(today.lo)}° · rain ${r(today.pop)}%  `}</Text>
          <Text color={dot(today.conf)} style={{ fontSize: 10 }}>●</Text>
        </Row>
      ) : (
        <Text color="#8ea0bb" style={{ fontSize: 12 }}>{props.agree}</Text>
      )}
      <Spacer modifiers={[size(1, 6)]} />
      {props.days.slice(1, 4).map((d) => (
        <Row key={d.date} modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="spaceBetween">
          <Text color="#e5edf7" style={{ fontSize: 12 }}>{d.label}</Text>
          <Text style={{ fontSize: 12 }}>{`${d.icon} `}</Text>
          <Text color="#38bdf8" style={{ fontSize: 12 }}>{`${r(d.pop)}%`}</Text>
          <Text color="#ffffff" style={{ fontSize: 12 }}>{`${r(d.hi)}/${r(d.lo)}`}</Text>
          <Text color={dot(d.conf)} style={{ fontSize: 9 }}>●</Text>
        </Row>
      ))}
      {props.updatedAt !== '' && <Text color="#8ea0bb" style={{ fontSize: 10 }}>{`Updated ${props.updatedAt}`}</Text>}
    </Column>
  );
};

export default createWidget<ForecastWidgetProps>('SkyCastForecast', ForecastWidget, EMPTY_WIDGET);
