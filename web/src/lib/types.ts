// Interfaces mirroring docs/server-api.md exactly; the server emits metric-only JSON
// (°C, km/h, mm, hPa, km) and formats at render, like the mobile app's
// core/.../model/Units.kt does.

/** Raw NWS icon codes parsed server-side (docs "Icons and conditions"). */
export interface IconCode {
  code: string;
  pop: number | null;
}

export interface IconSpec {
  isDay: boolean;
  codes: IconCode[];
}

/** The higher-rank of the icon codes; drives the hero sky gradient (mobile ui/.../WeatherColors.kt). */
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
  /** keys.pollen gates the pollen card; without it /api/pollen answers available:false. */
  keys: { owm: boolean; airnow: boolean; pollen?: boolean; weewx?: boolean };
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
  /** docs /api/current: "weewx" wins when the home station answers fresh (mobile chooseCurrent). */
  source: "weewx" | "observation" | "hourly_estimate";
  timeZone: string;
  observedAt: string | null;
  /** weewx results carry the configured SAMW_WEEWX_NAME (default "My WeeWX station"). */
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
  windGustKph: number | null;
  windDirection: number | null;
  precipMm: number | null;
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
  iceMm: number | null;
  /** New daily fields (docs /api/forecast): the 7-day expander shows these. */
  maxGustKph: number | null;
  /** Sustained daily max (docs, for the ported OutageEstimator). Servers before the contract
   * extension omit it; the hazards lib falls back to the max of the day/night halves. */
  windMaxKph?: number | null;
  thunderProb: number | null;
  humidityRange: [number, number] | null;
  cloudRange: [number, number] | null;
  // Either half can be null: today's entry is "Tonight"-style (night only) after its day
  // period has passed, and a far-out first/last period can lack a night.
  day: DayHalf | null;
  night: DayHalf | null;
}

export interface ForecastResponse {
  timeZone: string;
  hourly: HourPeriod[];
  daily: DayPeriod[];
  /** /api/forecast?past=N (docs/server-api.md): the hours *behind* now, Open-Meteo analysis —
   * estimates of what actually fell, powering the storm card's post-storm recap. */
  past?: PastHour[] | null;
}

/** One past hour on the recap series; wall-time start in the place's zone. */
export interface PastHour {
  start: string;
  temperatureC: number | null;
  precipMm: number | null;
  snowCm: number | null;
  rainMm: number | null;
  windSpeedKph: number | null;
  windGustKph: number | null;
  windDirection: number | null;
  humidity: number | null;
  skyCover: number | null;
  condition: string;
}

/** /api/outages (docs/server-api.md): best-effort utility counts for the storm card's live row. */
export interface OutageRegion {
  name: string;
  customersOut: number;
  customersTotal: number | null;
}

export interface OutageResponse {
  supported: boolean;
  utility: string | null;
  town: string | null;
  customersOut: number | null;
  customersTotal: number | null;
  percent: number | null;
  regions: OutageRegion[] | null;
  nearby: OutageRegion[] | null;
  note: string | null;
  fetchedAt: string | null;
}

/** GeoJSON Polygon/MultiPolygon geometry of a storm-based alert area. */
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
  /** Where the server got them: "iem" when weather.gov's alert service is down and the
   * Iowa Environmental Mesonet's copy stands in (no full text). Absent = "nws". */
  source?: "nws" | "iem";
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

/** Gridded ACIS observations (docs /api/history); the in-progress day is included. */
export interface HistoryDay {
  date: string;
  maxTC: number | null;
  minTC: number | null;
  precipMm: number | null;
  snowCm: number | null;
}

export interface HistoryResponse {
  meta: { name?: string | null; lon?: number | null; lat?: number | null };
  days: HistoryDay[];
}

/** NOAA CO-OPS predictions (docs /api/tides); event times are absolute UTC. */
export interface TideStation {
  id: string;
  name: string;
  distanceKm: number;
}

export interface TideEvent {
  t: string;
  type: "high" | "low";
  heightM: number;
}

export interface TidesResponse {
  station: TideStation | null;
  waterTempC: number | null;
  events: TideEvent[];
}

/** USGS gages, sorted by distance, max 6 (docs /api/rivers). dischargeCms is m³/s. */
export interface RiverGage {
  id: string;
  name: string;
  distanceKm: number;
  stageM: number | null;
  stageChange6hM: number | null;
  dischargeCms: number | null;
  waterTempC: number | null;
  observedAt: string | null;
}

export interface RiversResponse {
  gages: RiverGage[];
}

/** Google Pollen (docs /api/pollen); hidden entirely when available:false. */
export interface PollenType {
  code: string;
  displayName: string;
  index: number | null;
  category: string | null;
}

export interface PollenDay {
  date: string;
  types: PollenType[];
}

export interface PollenResponse {
  available: boolean;
  days?: PollenDay[];
  treeIndex?: number | null;
  grassIndex?: number | null;
  weedIndex?: number | null;
}

/** The layer variables of docs/server-api.md GET /api/field (the windy-style radar overlays). */
export type FieldVar = "wind" | "gusts" | "temp" | "rh" | "pressure" | "clouds";

/**
 * Gridded field response. `values` is row-major from the NORTH edge (row 0 = maxLat), cells are
 * sample points at their centres; nulls are points the model lacks. `directions` (wind FROM,
 * degrees) is present only for var=wind. Everything stays metric — the SPA formats at render.
 */
export interface FieldResponse {
  var: FieldVar;
  units: string;
  nx: number;
  ny: number;
  /** [minLon, minLat, maxLon, maxLat], echoed from the request. */
  bbox: [number, number, number, number];
  hoursAhead: number;
  values: (number | null)[];
  directions: (number | null)[] | null;
  min: number;
  max: number;
  source: string;
}

export interface RadarFrame {
  epochMs: number;
  layer: string;
  label: string;
  /** Set on the HRRR future-cast frames (docs /api/radar/times). */
  isForecast?: boolean;
}

export interface RadarFrames {
  base: string;
  frames: RadarFrame[];
  /** Up to 12 frames ahead of now (15-minute offsets); empty when the HRRR run metadata is unreachable. */
  future?: RadarFrame[];
  maxZoom: number;
}
