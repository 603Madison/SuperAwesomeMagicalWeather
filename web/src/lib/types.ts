// Interfaces mirroring docs/server-api.md exactly; the server emits metric-only JSON
// (°C, km/h, mm, hPa, km) and formats at render, like core/.../model/Units.kt does on mobile.

/** Raw NWS icon codes parsed server-side (docs "Icons and conditions"). */
export interface IconCode {
  code: string;
  pop: number | null;
}

export interface IconSpec {
  isDay: boolean;
  codes: IconCode[];
}

/** The higher-rank of the icon codes; drives the hero sky gradient (ui/WeatherColors.kt). */
export type Condition =
  | "tornado" | "hurricane" | "tropical_storm" | "blizzard" | "thunderstorm" | "snow" | "wintry_mix"
  | "rain" | "showers" | "fog" | "haze" | "smoke" | "dust" | "wind" | "cloudy" | "mostly_cloudy"
  | "mostly_clear" | "clear" | "hot" | "cold" | "unknown";

export interface Health {
  status: string;
  version: string;
  uptimeSeconds: number;
}

export interface Meta {
  version: string;
  keys: { owm: boolean; airnow: boolean };
}

export interface GeoResult {
  name: string;
  admin1?: string | null;
  admin2?: string | null;
  country?: string | null;
  countryCode?: string | null;
  lat: number;
  lon: number;
}

export interface PlaceInfo {
  covered: boolean;
  timeZone: string | null;
  city: string | null;
  state: string | null;
  gridId: string | null;
  gridX: number | null;
  gridY: number | null;
  radarStation: string | null;
}

export interface Current {
  source: "observation" | "hourly_estimate";
  timeZone: string;
  observedAt: string | null;
  stationName: string | null;
  text: string | null;
  icon: IconSpec | null;
  condition: Condition | null;
  temperatureC: number | null;
  feelsLikeC: number | null;
  humidity: number | null;
  dewpointC: number | null;
  windSpeedKph: number | null;
  windGustKph: number | null;
  windDirection: number | null;
  pressureHpa: number | null;
  visibilityKm: number | null;
  precipitationMm: number | null;
  isNight: boolean | null;
}

export interface HourPeriod {
  start: string;
  isDay: boolean;
  text: string | null;
  icon: IconSpec | null;
  condition: Condition | null;
  temperatureC: number | null;
  feelsLikeC: number | null;
  precipProb: number | null;
  precipMm: number | null;
  snowCm: number | null;
  iceMm: number | null;
  windSpeedKph: number | null;
  windGustKph: number | null;
  windDirection: number | null;
  humidity: number | null;
  dewpointC: number | null;
  skyCover: number | null;
  thunderProb: number | null;
}

export interface DayHalf {
  text: string | null;
  icon: IconSpec | null;
  condition: Condition | null;
  windSpeedKph: number | null;
  windDirection: number | null;
}

export interface DayPeriod {
  date: string;
  sunrise: string | null;
  sunset: string | null;
  highC: number | null;
  lowC: number | null;
  pop: number | null;
  precipMm: number | null;
  snowCm: number | null;
  day: DayHalf;
  night: DayHalf;
}

export interface ForecastResponse {
  timeZone: string;
  hourly: HourPeriod[];
  daily: DayPeriod[];
}

export interface AlertGeometry {
  type: string;
  coordinates: unknown;
}

export interface WeatherAlertItem {
  id: string;
  event: string;
  headline: string | null;
  description: string | null;
  instruction: string | null;
  severity: string | null;
  urgency: string | null;
  certainty: string | null;
  sent: string | null;
  effective: string | null;
  onset: string | null;
  expires: string | null;
  ends: string | null;
  areaDesc: string | null;
  senderName: string | null;
  geometry: AlertGeometry | null;
}

export interface AlertsResponse {
  alerts: WeatherAlertItem[];
}

/** 15-minute steps (unix seconds) from Open-Meteo minutely_15; the SPA derives the "Rain in about 20 min" line. */
export interface Nowcast {
  time: number[];
  precipMm: number[];
  snowCm: number[];
}

export interface AirCurrent {
  time: string;
  usAqi: number | null;
  pm25Aqi: number | null;
  ozoneAqi: number | null;
  uvIndex: number | null;
}

export interface AirDay {
  date: string;
  usAqi: number | null;
}

export interface AirResponse {
  source: "cams" | "airnow";
  timeZone: string;
  current: AirCurrent | null;
  daily: AirDay[];
  hourly: { time: string[]; usAqi: (number | null)[]; uvIndex: (number | null)[] };
}

export interface AuroraBand {
  timeTag: string;
  kp: number;
  kind: "forecast" | "observed" | "estimated";
}

export interface AuroraResponse {
  bands: AuroraBand[];
}

export interface RadarFrame {
  epochMs: number;
  layer: string;
  label: string;
}

export interface RadarFrames {
  base: string;
  frames: RadarFrame[];
  maxZoom: number;
}
