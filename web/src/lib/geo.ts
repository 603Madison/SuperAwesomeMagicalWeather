// Port of the mobile core/.../alerts/AlertAreas.kt: where a place stands relative to a
// storm-based alert polygon, and the AlertAreas.describe wording used by the app's AlertBanner
// ("You're in the warning area" / "Warning area 12 km west of you").

import type { AlertGeometry, WeatherAlertItem } from "./types";
import type { Formatter } from "./units";
import { compass } from "./units";

export interface GeoPt {
  lat: number;
  lon: number;
}

/** Inside, or how far away and in which direction; null when the alert has no drawn area. */
export type AlertSpot = { kind: "inside" } | { kind: "outside"; km: number; bearingDeg: number } | null;

const MAX_POINTS = 2000;

/** Outer rings of a Polygon or MultiPolygon, bounded like the Kotlin (a huge geometry can't run away). */
export function parseRings(geometry: AlertGeometry | null | undefined): GeoPt[][] | null {
  if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) return null;
  const coords = geometry.coordinates;
  const polygons: unknown[] = geometry.type === "Polygon" ? [coords] : Array.isArray(coords) ? coords : [];
  let total = 0;
  const rings: GeoPt[][] = [];
  for (const poly of polygons) {
    const outer = Array.isArray(poly) ? poly[0] : null;
    if (!Array.isArray(outer)) continue;
    const ring: GeoPt[] = [];
    for (const pt of outer) {
      if (!Array.isArray(pt)) continue;
      const lon = pt[0];
      const lat = pt[1];
      if (typeof lon !== "number" || typeof lat !== "number") continue;
      if (++total > MAX_POINTS || lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
      ring.push({ lat, lon });
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings.length > 0 ? rings : null;
}

/** Ray casting on longitude/latitude, fine at the size of a warning (AlertAreas.contains). */
export function ringContains(ring: GeoPt[], p: GeoPt): boolean {
  let inside = false;
  let j = ring.length - 1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat &&
      p.lon < ((b.lon - a.lon) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
    j = i;
  }
  return inside;
}

const toRad = (d: number) => (d * Math.PI) / 180;

/** Solar.distanceKm on mobile: great-circle km. */
function distanceKm(a: GeoPt, b: GeoPt): number {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** NearestOnSegment on mobile: closest point on a–b in a local flat projection around p. */
function nearestOnSegment(p: GeoPt, a: GeoPt, b: GeoPt): GeoPt {
  const k = Math.cos(toRad(p.lat));
  const ax = (a.lon - p.lon) * k;
  const ay = a.lat - p.lat;
  const bx = (b.lon - p.lon) * k;
  const by = b.lat - p.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

function bearing(from: GeoPt, to: GeoPt): number {
  const k = Math.cos(toRad(from.lat));
  const deg = (Math.atan2((to.lon - from.lon) * k, to.lat - from.lat) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** AlertAreas.spot: inside, or the nearest edge distance plus bearing; null without a drawn area. */
export function alertSpot(alert: WeatherAlertItem, place: GeoPt): AlertSpot {
  const rings = parseRings(alert.geometry);
  if (!rings) return null;
  if (rings.some((ring) => ringContains(ring, place))) return { kind: "inside" };
  let best: { km: number; target: GeoPt } | null = null;
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const c = nearestOnSegment(place, ring[i], ring[i + 1]);
      const d = distanceKm(place, c);
      if (!best || d < best.km) best = { km: d, target: c };
    }
  }
  if (!best) return null;
  return { kind: "outside", km: best.km, bearingDeg: bearing(place, best.target) };
}

/** AlertAreas.direction: the 16-point compass name folded to eight plain words. */
function direction(compassName: string): string {
  switch (compassName) {
    case "N": return "north";
    case "NNE": case "NE": case "ENE": return "northeast";
    case "E": return "east";
    case "ESE": case "SE": case "SSE": return "southeast";
    case "S": return "south";
    case "SSW": case "SW": case "WSW": return "southwest";
    case "W": return "west";
    default: return "northwest";
  }
}

/** AlertAreas.describe: "You're in the warning area", "Warning area 12 km west of you". */
export function describeSpot(spot: AlertSpot, alert: WeatherAlertItem, f: Formatter): string | null {
  if (!spot) return null;
  const lower = alert.event.toLowerCase();
  const kind = lower.endsWith("warning") ? "warning" : lower.endsWith("watch") ? "watch" : lower.endsWith("advisory") ? "advisory" : "alert";
  if (spot.kind === "inside") return `You're in the ${kind} area`;
  if (spot.km < 1.5) return `You're at the edge of the ${kind} area`;
  const cap = kind.charAt(0).toUpperCase() + kind.slice(1);
  return `${cap} area ${f.distance(spot.km)} ${direction(compass(spot.bearingDeg))} of you`;
}
