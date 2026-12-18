import type {
  AlertsResponse, AirResponse, AuroraResponse, Current, ForecastResponse, GeoResult, Health, Meta,
  Nowcast, PlaceInfo, RadarFrames, WeatherAlertItem,
} from "./types";

/** An error from the server, with the `message` sentence meant for people. */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function get<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "same-origin" });
  } catch {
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

/** The contract wants lat/lon with 4 decimal places max (`GeoPoint.nwsKey()` rounding). */
const coords = (lat: number, lon: number) => `lat=${q(lat.toFixed(4))}&lon=${q(lon.toFixed(4))}`;

export const api = {
  health: () => get<Health>("/api/health"),
  meta: () => get<Meta>("/api/meta"),
  geoSearch: (query: string) => get<{ results: GeoResult[] }>(`/api/geo/search?q=${q(query)}`),
  place: (lat: number, lon: number) => get<PlaceInfo>(`/api/place?${coords(lat, lon)}`),
  current: (lat: number, lon: number) => get<Current>(`/api/current?${coords(lat, lon)}`),
  forecast: (lat: number, lon: number) => get<ForecastResponse>(`/api/forecast?${coords(lat, lon)}`),
  alerts: (lat: number, lon: number) => get<AlertsResponse>(`/api/alerts?${coords(lat, lon)}`),
  nowcast: (lat: number, lon: number) => get<Nowcast>(`/api/nowcast?${coords(lat, lon)}`),
  air: (lat: number, lon: number) => get<AirResponse>(`/api/air?${coords(lat, lon)}`),
  aurora: () => get<AuroraResponse>("/api/aurora"),
  radarTimes: () => get<RadarFrames>("/api/radar/times"),
};

/**
 * The alert class, from the event name, exactly like AlertsScreen.kt colors it:
 * warning #D32F2F, watch #EF6C00, advisory #E0A800, statement #1E88E5, other #607D8B.
 */
export function alertCategory(alert: WeatherAlertItem): "warning" | "watch" | "advisory" | "statement" | "other" {
  const e = alert.event.toLowerCase();
  if (e.includes("warning")) return "warning";
  if (e.includes("watch")) return "watch";
  if (e.includes("advisory")) return "advisory";
  if (e.includes("statement") || e.includes("outlook")) return "statement";
  return "other";
}
