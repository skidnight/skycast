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
  temp?: number | null; // consensus temp for this timeline entry's hour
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
  icon: '·',
  updated: 0,
  updatedAt: '',
  stale: true,
  agree: 'Open SkyCast to load the forecast',
  days: [],
};

// iOS stores widget props in UserDefaults, which only accepts property-list values:
// a null anywhere (e.g. temp: null) raises an NSException that surfaces in JS as
// "Exception in HostFunction: <unknown>". Drop null/undefined keys before handing
// props to native; the widget treats a missing value the same as null.
export function plistSafe<T>(props: T): T {
  return JSON.parse(JSON.stringify(props, (_k, v) => (v === null ? undefined : v)));
}
