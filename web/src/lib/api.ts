import type {
  AlertsResponse, AirResponse, AuroraResponse, Current, FieldResponse, FieldVar, ForecastResponse, GeoResult,
  Health, HistoryResponse, Meta, Nowcast, OutageResponse, PlaceInfo, RadarFrames, RiversResponse, TidesResponse, PollenResponse,
  WeatherAlertItem,
} from "./types";

/** An error from the server, with the `message` sentence meant for people. */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "same-origin", signal });
  } catch (err) {
    // A caller-side abort is not a server failure — re-throw it untouched so the Radar page can
    // tell "stale, cancel quietly" from "network is down" (the supersede guard in state.ts idiom).
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "Can't reach the server");
  }
  const text = await response.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = (data?.message ?? data?.error) as string | undefined;
    throw new ApiError(response.status, message ?? `The server answered ${response.status}`);
  }
  return data as T;
}

const q = encodeURIComponent;

/** The contract wants lat/lon with 4 decimal places max (the mobile GeoPoint.nwsKey() rounding). */
const coords = (lat: number, lon: number) => `lat=${q(lat.toFixed(4))}&lon=${q(lon.toFixed(4))}`;

export const api = {
  health: () => get<Health>("/api/health"),
  meta: () => get<Meta>("/api/meta"),
  geoSearch: (query: string) => get<{ results: GeoResult[] }>(`/api/geo/search?q=${q(query)}`),
  place: (lat: number, lon: number) => get<PlaceInfo>(`/api/place?${coords(lat, lon)}`),
  current: (lat: number, lon: number) => get<Current>(`/api/current?${coords(lat, lon)}`),
  // past=36 pulls the recap series (docs/server-api.md) the storm card shows after a storm passes.
  forecast: (lat: number, lon: number) => get<ForecastResponse>(`/api/forecast?${coords(lat, lon)}&past=36`),
  alerts: (lat: number, lon: number) => get<AlertsResponse>(`/api/alerts?${coords(lat, lon)}`),
  nowcast: (lat: number, lon: number) => get<Nowcast>(`/api/nowcast?${coords(lat, lon)}`),
  air: (lat: number, lon: number) => get<AirResponse>(`/api/air?${coords(lat, lon)}`),
  aurora: () => get<AuroraResponse>("/api/aurora"),
  /**
   * days=60 covers the ports that want recent weather (GDD since March, foliage's
   * nights since September, the rain-check dots); the docs default is 7, and `days`
   * is the contract's own parameter. If the server clamps it, the cards just cover
   * fewer days.
   */
  history: (lat: number, lon: number, days = 60) => get<HistoryResponse>(`/api/history?${coords(lat, lon)}&days=${days}`),
  tides: (lat: number, lon: number) => get<TidesResponse>(`/api/tides?${coords(lat, lon)}`),
  rivers: (lat: number, lon: number) => get<RiversResponse>(`/api/rivers?${coords(lat, lon)}`),
  /** Utility outage counts for the storm card's live row (docs/server-api.md /api/outages). */
  outages: (lat: number, lon: number, town: string | null) =>
    get<OutageResponse>(`/api/outages?${coords(lat, lon)}${town ? `&town=${q(town)}` : ""}`),
  /** Without a server key this answers 200 with available:false; the card hides silently. */
  pollen: (lat: number, lon: number) => get<PollenResponse>(`/api/pollen?${coords(lat, lon)}`),
  radarTimes: () => get<RadarFrames>("/api/radar/times"),
  /**
   * The gridded layer field (docs /api/field). bbox is minLon,minLat,maxLon,maxLat; `res` is the
   * grid width the server clamps to 8..24, `hoursAhead` to 0..120. bbox is rounded to 3 decimals
   * like the other coordinate params — the server quantizes its cache to quarter degrees anyway,
   * and a stable string keeps the client's supersede-guard key from jittering mid-pan.
   */
  field: (variable: FieldVar, bbox: [number, number, number, number], hoursAhead: number, res: number, signal?: AbortSignal) =>
    get<FieldResponse>(
      `/api/field?var=${q(variable)}&bbox=${bbox.map((n) => q(n.toFixed(3))).join(",")}&hoursAhead=${q(hoursAhead)}&res=${q(res)}`,
      signal,
    ),
};

/**
 * The alert class, from the event name, exactly like the mobile ui/.../AlertsScreen.kt
 * colors it: warning #D32F2F, watch #EF6C00, advisory #E0A800, statement #1E88E5, other #607D8B.
 */
export function alertCategory(alert: WeatherAlertItem): "warning" | "watch" | "advisory" | "statement" | "other" {
  const e = alert.event.toLowerCase();
  if (e.includes("warning")) return "warning";
  if (e.includes("watch")) return "watch";
  if (e.includes("advisory")) return "advisory";
  if (e.includes("statement") || e.includes("outlook")) return "statement";
  return "other";
}
