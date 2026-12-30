// App identity, contact links and the third-party credits shown on the About & Data Sources screen.
// Credits list only services the code actually calls (see sources.ts, scoreboard.ts, verification.ts,
// Radar.tsx). Keep this in sync when a source is added or removed.
import appJson from '../app.json';
import { OPTIONAL_SOURCES } from './sources';
import { CONTACT_EMAIL } from './userAgent';

export const APP_NAME = appJson.expo.name;
export const APP_VERSION = appJson.expo.version;
export const APP_BUILD = appJson.expo.ios.buildNumber;
export const PUBLISHER = 'VectorForge, LLC';
export const PUBLISHER_URL = 'https://vectorforgehq.app';
export const PRIVACY_POLICY_URL = 'https://privacy.vectorforgehq.app/skycast';
// Published contact address on vectorforgehq.app (site footer + organisation metadata). Defined in
// userAgent.ts because every native API request also sends it in its User-Agent.
export const SUPPORT_EMAIL = CONTACT_EMAIL;

// Optional tip jar. SkyCast is free: no subscription, no ads, no perks for tipping (Open-Meteo's terms
// allow voluntary donations on the free API). One page serves the app, the website and
// .github/FUNDING.yml. null = not set up yet, so the About screen hides the row.
export const TIP_JAR_URL: string | null = null; // planned: 'https://buymeacoffee.com/vectorforgehq'
// Where the in-app link may show. iOS stays off: outside the US storefront Apple only allows tips to the
// developer through In-App Purchase (App Review Guidelines 3.1.1 / 3.1.1(a)), so iOS needs consumable IAP
// tip products (or a US-storefront-only link) once VectorForge's own Apple developer account exists.
// Android: Google's Payments FAQ treats a tip that unlocks nothing as a peer-to-peer payment.
const TIP_JAR_PLATFORMS = ['web', 'android'];
export function tipJarUrl(os: string): string | null {
  return TIP_JAR_URL && TIP_JAR_PLATFORMS.includes(os) ? TIP_JAR_URL : null;
}

export type Credit = {
  name: string;
  line: string; // the credit/attribution line as the provider asks for it
  used: string; // what SkyCast uses it for
  licence: string;
  url: string;
  licenceUrl?: string;
};

export const CREDITS: Credit[] = [
  {
    name: 'Open-Meteo',
    line: 'Weather data by Open-Meteo.com',
    used: 'Model forecasts (Forecast API; its recent past is the scorecard\'s estimated truth outside the US), city search (Geocoding API), and, where enabled, past model runs to backfill the scorecard and model weighting (Previous Runs API).',
    licence: 'CC BY 4.0',
    url: 'https://open-meteo.com/',
    licenceUrl: 'https://open-meteo.com/en/licence',
  },
  {
    name: 'ECMWF',
    line: 'IFS model data © European Centre for Medium-Range Weather Forecasts (ECMWF), via Open-Meteo',
    used: 'The "ECMWF" source.',
    licence: 'CC BY 4.0',
    url: 'https://www.ecmwf.int/',
    licenceUrl: 'https://www.ecmwf.int/en/forecasts/datasets/open-data',
  },
  {
    name: 'NOAA NCEP',
    line: 'GFS/HRRR model data from NOAA National Centers for Environmental Prediction, via Open-Meteo',
    used: 'The "GFS (NOAA)" source.',
    licence: 'Public domain (US Government)',
    url: 'https://www.weather.gov/ncep/',
    licenceUrl: 'https://www.weather.gov/disclaimer',
  },
  {
    name: 'Deutscher Wetterdienst (DWD)',
    line: 'ICON model data: Deutscher Wetterdienst, via Open-Meteo',
    used: 'The "ICON (DWD)" source.',
    licence: 'CC BY 4.0',
    url: 'https://www.dwd.de/',
    licenceUrl: 'https://www.dwd.de/EN/service/copyright/copyright_node.html',
  },
  {
    name: 'Environment and Climate Change Canada',
    line: 'Data Source: Environment and Climate Change Canada (GEM model, Canadian Meteorological Centre), via Open-Meteo',
    used: 'The "GEM (Canada)" source.',
    licence: 'ECCC Data Server End-use Licence',
    url: 'https://weather.gc.ca/model_forecast/model_e.html',
    licenceUrl: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
  },
  {
    name: 'GeoNames',
    line: 'Place names from GeoNames, via Open-Meteo Geocoding',
    used: 'City search results.',
    licence: 'CC BY 4.0',
    url: 'https://www.geonames.org/',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  },
  {
    name: 'MET Norway',
    line: 'Data from MET Norway (The Norwegian Meteorological Institute)',
    used: 'The "MET Norway" source (api.met.no Locationforecast).',
    licence: 'NLOD 2.0 / CC BY 4.0',
    url: 'https://api.met.no/',
    licenceUrl: 'https://api.met.no/doc/License',
  },
  {
    name: 'NOAA National Weather Service',
    line: 'Forecasts, alerts and station observations from the National Weather Service (api.weather.gov). Not endorsed by NOAA/NWS.',
    used: 'The "NWS (official)" source, severe weather alerts, and observations for model scoring (US only).',
    licence: 'Public domain (US Government)',
    url: 'https://www.weather.gov/',
    licenceUrl: 'https://www.weather.gov/disclaimer',
  },
  {
    name: 'Iowa Environmental Mesonet',
    line: 'NEXRAD radar (NOAA) and station daily summaries via the Iowa Environmental Mesonet, Iowa State University',
    used: 'US radar tiles and the official daily highs/lows the scorecard grades against.',
    licence: 'Public domain',
    url: 'https://mesonet.agron.iastate.edu/',
    licenceUrl: 'https://mesonet.agron.iastate.edu/disclaimer.php',
  },
  {
    name: 'RainViewer',
    line: 'Weather data by RainViewer',
    used: 'Radar outside the US.',
    licence: 'RainViewer API terms (free tier: personal/educational use)',
    url: 'https://www.rainviewer.com/',
    licenceUrl: 'https://www.rainviewer.com/api.html',
  },
  {
    name: 'Esri',
    line: 'Powered by Esri. Basemap sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community',
    used: 'Dark gray base map and labels under the radar.',
    licence: 'Esri terms of use',
    url: 'https://www.esri.com/',
    licenceUrl: 'https://www.esri.com/en-us/legal/terms/full-master-agreement',
  },
  {
    name: 'OpenStreetMap',
    line: '© OpenStreetMap contributors (part of the Esri basemap)',
    used: 'Map data in the radar base map.',
    licence: 'ODbL',
    url: 'https://www.openstreetmap.org/copyright',
  },
  {
    name: 'Leaflet',
    line: 'Leaflet map library, loaded from unpkg.com',
    used: 'Draws the radar map.',
    licence: 'BSD 2-Clause',
    url: 'https://leafletjs.com/',
  },
];

// Keyed sources appear only when their API key was set at build time (the app never calls them otherwise).
const OPTIONAL_CREDITS: Record<string, Credit> = {
  'Pirate Weather': {
    name: 'Pirate Weather',
    line: 'Powered by Pirate Weather',
    used: 'The optional "Pirate Weather" source.',
    licence: 'Pirate Weather terms',
    url: 'https://pirateweather.net/',
  },
  'Tomorrow.io': {
    name: 'Tomorrow.io',
    line: 'Powered by Tomorrow.io',
    used: 'The optional "Tomorrow.io" source.',
    licence: 'Tomorrow.io terms',
    url: 'https://www.tomorrow.io/',
  },
};

export function activeCredits(): Credit[] {
  return [...CREDITS, ...OPTIONAL_SOURCES.filter((o) => o.enabled && OPTIONAL_CREDITS[o.name]).map((o) => OPTIONAL_CREDITS[o.name])];
}
