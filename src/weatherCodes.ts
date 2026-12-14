// WMO weather interpretation codes -> label + icon
const MAP: Record<number, [string, string]> = {
  0: ['Clear', '☀️'],
  1: ['Mostly clear', '🌤️'],
  2: ['Partly cloudy', '⛅'],
  3: ['Overcast', '☁️'],
  45: ['Fog', '🌫️'],
  48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️'],
  53: ['Drizzle', '🌦️'],
  55: ['Heavy drizzle', '🌧️'],
  56: ['Freezing drizzle', '🌧️'],
  57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'],
  63: ['Rain', '🌧️'],
  65: ['Heavy rain', '🌧️'],
  66: ['Freezing rain', '🧊'],
  67: ['Freezing rain', '🧊'],
  71: ['Light snow', '🌨️'],
  73: ['Snow', '🌨️'],
  75: ['Heavy snow', '❄️'],
  77: ['Snow grains', '🌨️'],
  80: ['Showers', '🌦️'],
  81: ['Showers', '🌧️'],
  82: ['Heavy showers', '⛈️'],
  85: ['Snow showers', '🌨️'],
  86: ['Snow showers', '❄️'],
  95: ['Thunderstorms', '⛈️'],
  96: ['Storms + hail', '⛈️'],
  99: ['Storms + hail', '⛈️'],
};

export function wx(code: number | null): { label: string; icon: string } {
  if (code == null) return { label: '—', icon: '·' };
  const hit = MAP[code] ?? MAP[Object.keys(MAP).map(Number).filter((k) => k <= code).pop() ?? 0];
  return { label: hit[0], icon: hit[1] };
}
