// Props shared by the iOS and Android forecast widgets. Widgets run in an isolated
// runtime with no fetching, so everything they show is precomputed by the app
// (src/widgetData.ts) and pushed in through these props.

export type WidgetConf = 'high' | 'medium' | 'low' | 'n/a';

export type WidgetDay = {
  date: string; // YYYY-MM-DD, used for the tap-through deep link
  label: string; // "Today", "Sat"
  hi: number | null;
  lo: number | null;
  pop: number | null;
  icon: string; // emoji from weatherCodes
  cond: string; // "Partly cloudy"
  conf: WidgetConf;
};

export type ForecastWidgetProps = {
  place: string;
  unit: 'F' | 'C';
  temp: number | null; // consensus temp for this timeline entry's hour
  icon: string;
  updated: number; // ms epoch of the forecast fetch
  updatedAt: string; // "2:15 PM", for Android which can't render relative dates
  stale: boolean; // true once the data is > 6h old: dim the confidence dots
  agree: string; // short agreement note, e.g. "rain 60%, models agree"
  days: WidgetDay[]; // today + next 3
};

export const EMPTY_WIDGET: ForecastWidgetProps = {
  place: 'SkyCast',
  unit: 'F',
  temp: null,
  icon: '·',
  updated: 0,
  updatedAt: '',
  stale: true,
  agree: 'Open SkyCast to load the forecast',
  days: [],
};
