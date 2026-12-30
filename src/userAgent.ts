// The User-Agent every native SkyCast request sends, so providers (Open-Meteo, MET Norway, NWS, IEM...) can
// see which app is calling and how to reach us before they throttle or block it. MET Norway and NWS require
// an identifying UA; Open-Meteo applies its limits per application.
//
// Browsers don't let pages set User-Agent (it's a forbidden header, and trying would force a CORS
// preflight), so on web nothing is added and the browser's own UA + Origin identify the site.
//
// Kept in its own tiny module (not appInfo.ts, which imports sources.ts) so http.ts and sources.ts can use
// it without an import cycle. Plain TS, no React Native imports.
import appJson from '../app.json';

export const CONTACT_EMAIL = 'Ethan@vectorforgehq.app';
export const WEB_APP_URL = 'https://skycast.vectorforgehq.app';
export const USER_AGENT = `SkyCast/${appJson.expo.version} (+${WEB_APP_URL}; ${CONTACT_EMAIL})`;

// Evaluated per call (not at import) so tests can switch between "native" and "web".
export const isBrowser = () => typeof document !== 'undefined';

// `headers` plus our User-Agent on native; unchanged on web. Never overrides a UA the caller set.
export function withUserAgent(headers?: Record<string, string>): Record<string, string> | undefined {
  if (isBrowser()) return headers;
  if (headers && Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) return headers;
  return { ...headers, 'User-Agent': USER_AGENT };
}
