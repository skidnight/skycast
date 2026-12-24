// iOS home + lock screen widget (SwiftUI via Expo UI). Everything inside the
// 'widget' function runs in an isolated runtime: no imports at runtime, no
// module-scope constants, no hooks. Data comes from src/widgetData.ts.
import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit, opacity, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import { EMPTY_WIDGET, type ForecastWidgetProps } from './types';

const ForecastWidget = (props: ForecastWidgetProps, env: WidgetEnvironment) => {
  'widget';
  const CONF: Record<string, string> = { high: '#22c55e', medium: '#eab308', low: '#ef4444', 'n/a': '#64748b' };
  const BG = '#0b1220';
  const DIM = '#8ea0bb';
  const r = (x?: number | null) => (x == null ? '—' : String(Math.round(x)));
  const today = props.days[0];
  const dotOpacity = props.stale ? 0.35 : 1;
  const link = (date?: string) => widgetURL(date ? `skycast://day/${date}` : 'skycast://');
  const confWord = (c: string) => (c === 'high' ? 'models agree' : c === 'medium' ? 'models mostly agree' : c === 'low' ? 'models split' : 'one source');

  // Lock screen: inline text next to the clock
  if (env.widgetFamily === 'accessoryInline') {
    return <Text modifiers={[link(today?.date)]}>{today ? `${props.icon} ${r(props.temp)}° · rain ${r(today.pop)}%` : 'SkyCast'}</Text>;
  }
  // Lock screen: circular
  if (env.widgetFamily === 'accessoryCircular') {
    return (
      <VStack spacing={0} modifiers={[link(today?.date), containerBackground('#00000000', 'widget')]}>
        <Text modifiers={[font({ size: 20, weight: 'semibold' })]}>{r(props.temp)}°</Text>
        <Text modifiers={[font({ size: 11 }), opacity(dotOpacity)]}>{today ? `${r(today.pop)}%` : ''}</Text>
      </VStack>
    );
  }
  // Lock screen: rectangular. "42° ☁️ / rain 60%, models agree / updated 2h ago"
  if (env.widgetFamily === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[link(today?.date), containerBackground('#00000000', 'widget')]}>
        <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>{`${r(props.temp)}° ${props.icon}  H${r(today?.hi ?? null)} L${r(today?.lo ?? null)}`}</Text>
        <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>{today ? `rain ${r(today.pop)}%, ${confWord(today.conf)}` : props.agree}</Text>
        {props.updated > 0 && (
          <Text modifiers={[font({ size: 11 }), opacity(0.7)]} date={new Date(props.updated)} dateStyle="relative" />
        )}
      </VStack>
    );
  }

  // plain element, not a nested component: keep the widget body a single pure function
  const updated =
    props.updated > 0 ? (
      <HStack spacing={3}>
        <Text modifiers={[font({ size: 10 }), foregroundStyle(DIM)]}>Updated</Text>
        <Text modifiers={[font({ size: 10 }), foregroundStyle(DIM)]} date={new Date(props.updated)} dateStyle="relative" />
        <Text modifiers={[font({ size: 10 }), foregroundStyle(DIM)]}>ago</Text>
      </HStack>
    ) : (
      <Text modifiers={[font({ size: 10 }), foregroundStyle(DIM)]}>{props.agree}</Text>
    );

  // Home screen small: today's temp, icon, hi/lo, rain, confidence dot
  if (env.widgetFamily === 'systemSmall' || !today) {
    return (
      <VStack alignment="leading" spacing={2} modifiers={[link(today?.date), containerBackground(BG, 'widget')]}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle('#e5edf7'), lineLimit(1)]}>{props.place}</Text>
        <HStack spacing={4}>
          <Text modifiers={[font({ size: 34, weight: 'medium' }), foregroundStyle('#ffffff')]}>{`${r(props.temp)}°`}</Text>
          <Text modifiers={[font({ size: 24 })]}>{props.icon}</Text>
        </HStack>
        {today && <Text modifiers={[font({ size: 12 }), foregroundStyle('#e5edf7'), lineLimit(1)]}>{`H ${r(today.hi)}° L ${r(today.lo)}° · ${r(today.pop)}%`}</Text>}
        {today && (
          <HStack spacing={4}>
            <Text modifiers={[font({ size: 10 }), foregroundStyle(CONF[today.conf]), opacity(dotOpacity)]}>●</Text>
            <Text modifiers={[font({ size: 11 }), foregroundStyle(DIM), lineLimit(1)]}>{confWord(today.conf)}</Text>
          </HStack>
        )}
        <Spacer />
        {updated}
      </VStack>
    );
  }

  // Home screen medium/large: today + next 3 days, each with its own dot
  return (
    <HStack spacing={12} modifiers={[link(today.date), containerBackground(BG, 'widget')]}>
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle('#e5edf7'), lineLimit(1)]}>{props.place}</Text>
        <Text modifiers={[font({ size: 34, weight: 'medium' }), foregroundStyle('#ffffff')]}>{`${r(props.temp)}° ${props.icon}`}</Text>
        <Text modifiers={[font({ size: 12 }), foregroundStyle('#e5edf7'), lineLimit(1)]}>{today.cond}</Text>
        <Spacer />
        {updated}
      </VStack>
      <Spacer />
      <VStack alignment="leading" spacing={5}>
        {props.days.slice(0, 4).map((d) => (
          <HStack key={d.date} spacing={6} modifiers={[link(d.date)]}>
            <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle('#e5edf7')]}>{d.label}</Text>
            <Spacer />
            <Text modifiers={[font({ size: 13 })]}>{d.icon}</Text>
            <Text modifiers={[font({ size: 12 }), foregroundStyle('#38bdf8')]}>{`${r(d.pop)}%`}</Text>
            <Text modifiers={[font({ size: 12 }), foregroundStyle('#ffffff')]}>{`${r(d.hi)}/${r(d.lo)}`}</Text>
            <Text modifiers={[font({ size: 9 }), foregroundStyle(CONF[d.conf]), opacity(dotOpacity)]}>●</Text>
          </HStack>
        ))}
      </VStack>
    </HStack>
  );
};

export default createWidget<ForecastWidgetProps>('SkyCastForecast', ForecastWidget, EMPTY_WIDGET);
