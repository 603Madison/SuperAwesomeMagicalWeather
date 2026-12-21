// Port of the mobile core/.../aurora/Aurora.kt AuroraAdvisor — the decision layer behind the
// (now gated) Aurora card. A night is only worth a card when the peak Kp over its dark window
// puts the auroral oval within reach of this place: geomagnetic latitude at/above the oval edge
// means overhead, within 3° of it means visible low on the horizon, within 5° means a phone
// camera can still catch it (AuroraView.CAMERA). Anything else renders nothing.
//
// SIMPLIFICATION vs the Kotlin (documented per the brief): AuroraAdvisor.night() calls
// Solar.elevationDegrees at 30-minute steps and keeps only times with the sun more than 12°
// below the horizon (nautical twilight). The web has no solar-position code, so it uses the
// daily sunrise/sunset the contract already sends: the dark window is [sunset+30min,
// nextSunrise−30min]. Within an hour of the real −12° window at mid-latitudes — plenty for a
// "worth looking up tonight?" call, which is all the card answers.

import type { AuroraBand, DayPeriod, HourPeriod } from "./types";
import { addDays, wallToEpoch } from "./time";

/** The 3-hour Kp block width (Aurora.kt BLOCK). */
const BLOCK_MS = 3 * 3_600_000;

// Geomagnetic north pole (IGRF-14 dipole, 2025) — Aurora.kt POLE_LAT/POLE_LON.
const POLE_LAT = 80.8;
const POLE_LON = -72.8;
// "Aurora high in the sky can be seen low on the horizon from about 3° farther away, and phone
// cameras pick up faint glow about 5° away" (Aurora.kt HORIZON_REACH / CAMERA_REACH).
const HORIZON_REACH = 3.0;
const CAMERA_REACH = 5.0;

export type AuroraView = "NONE" | "CAMERA" | "HORIZON" | "OVERHEAD";

/** Model.kt AuroraView labels, verbatim (the CAMERA hint line reuses the label wording). */
export const VIEW_LABELS: Record<AuroraView, string> = {
  NONE: "Not visible",
  CAMERA: "Phone camera only",
  HORIZON: "Low on the northern horizon",
  OVERHEAD: "Possibly overhead",
};

/** Aurora.kt AuroraAlerts.OVERCAST: nights cloudier than this are effectively written off. */
export const OVERCAST_CLOUD_PCT = 85;

/** AuroraAdvisor.geomagneticLatitude — dipole latitude of a geographic point. */
export function geomagneticLatitude(latitude: number, longitude: number): number {
  const rad = Math.PI / 180;
  const lat = latitude * rad;
  const pole = POLE_LAT * rad;
  const dLon = (longitude - POLE_LON) * rad;
  return Math.asin(Math.sin(lat) * Math.sin(pole) + Math.cos(lat) * Math.cos(pole) * Math.cos(dLon)) / rad;
}

/** AuroraAdvisor.ovalEdge — geomagnetic latitude of the oval's equatorward edge for a Kp. */
export const ovalEdge = (kp: number): number => 66.5 - 2.045 * kp;

/** AuroraAdvisor.view(kp, geomagneticLatitude). */
export function auroraView(kp: number, magLat: number): AuroraView {
  const lat = Math.abs(magLat);
  const edge = ovalEdge(kp);
  if (lat >= edge) return "OVERHEAD";
  if (lat >= edge - HORIZON_REACH) return "HORIZON";
  if (lat >= edge - CAMERA_REACH) return "CAMERA";
  return "NONE";
}

export interface AuroraNightReport {
  /** The calendar date whose evening starts the night (mobile AuroraNight.date). */
  date: string;
  maxKp: number;
  view: AuroraView;
  /** Epoch ms of the strongest predicted activity inside the dark window (peakAt). */
  peakAtMs: number | null;
  /** Mean cloud cover over the dark window, in %, or null when the hourly doesn't cover it. */
  cloudPercent: number | null;
}

/** Bands carry UTC times ("2026-12-18T21:00Z"); older files may lack the marker (treated as UTC). */
function bandEpoch(timeTag: string): number {
  const t = timeTag.trim().replace(" ", "T");
  const withZone = /Z|[+-]\d{2}:?\d{2}$/.test(t) ? t : `${t.slice(0, 16)}:00Z`;
  return Date.parse(withZone);
}

/** Shift an ISO wall string ("2026-12-18T17:27") by minutes, keeping the wall format. */
function shiftWall(iso: string, minutes: number): string {
  const [datePart, timePart] = iso.split("T");
  const base = Date.parse(`${datePart}T${(timePart ?? "00:00").slice(0, 5)}:00Z`) + minutes * 60_000;
  const d = new Date(base);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * One night's chances: dusk (sunset+30min) to dawn (next sunrise−30min); peak Kp over the
 * 3-hour blocks overlapping it; mean hourly skyCover when the forecast covers a third of the
 * window (Aurora.kt night() keeps `size >= darkTimes.size / 3` before averaging).
 * Returns null when the window or a still-ahead Kp overlap is missing.
 */
function nightReport(
  date: string,
  daily: DayPeriod[],
  hourly: HourPeriod[],
  bands: AuroraBand[],
  magLat: number,
  zone: string | null,
  nowMs: number,
): AuroraNightReport | null {
  const sunset = daily.find((d) => d.date === date)?.sunset;
  const sunriseNext = daily.find((d) => d.date === addDays(date, 1))?.sunrise;
  if (!sunset || !sunriseNext) return null;
  const duskWall = shiftWall(sunset, 30);
  const dawnWall = shiftWall(sunriseNext, -30);
  const dusk = wallToEpoch(duskWall, zone);
  const dawn = wallToEpoch(dawnWall, zone);
  if (Number.isNaN(dusk) || Number.isNaN(dawn) || dawn <= nowMs) return null; // already over

  const from = Math.max(dusk, nowMs); // only still-ahead times, like the Kotlin's filter
  const parsed = bands
    .map((b) => ({ start: bandEpoch(b.timeTag), kp: b.kp }))
    .filter((b) => Number.isFinite(b.start));
  const overlapping = parsed.filter((b) => b.start < dawn && b.start + BLOCK_MS > from);
  const peak = overlapping.reduce<AuroraBand["kp"] | null>(
    (best, b) => (best == null || b.kp > best ? b.kp : best), null,
  );
  if (peak == null) return null;
  const peakBlock = overlapping.reduce((a, b) => (b.kp > a.kp ? b : a));

  // Clouds: hourly skyCover (0..1) over the dark window; ISO wall strings compare lexicographically.
  const hours = hourly.filter((h) => h.start.slice(0, 16) >= duskWall && h.start.slice(0, 16) < dawnWall);
  const clouds = hours.map((h) => h.skyCover).filter((c): c is number => c != null);
  const spanHours = Math.max((dawn - dusk) / 3_600_000, 1);
  const cloudPercent = clouds.length >= spanHours / 3
    ? Math.round((clouds.reduce((s, c) => s + c, 0) / clouds.length) * 100)
    : null;

  return {
    date,
    maxKp: peak,
    view: auroraView(peak, magLat),
    peakAtMs: Math.max(peakBlock.start, from),
    cloudPercent,
  };
}

export interface AuroraOutlook {
  magLat: number;
  /** Southern-hemisphere places see the display to the south (HazardSections.kt horizon()). */
  southern: boolean;
  /** Tonight and tomorrow night whose view is not NONE — empty means: show no aurora UI at all. */
  nights: AuroraNightReport[];
}

/**
 * The gating question the brief sets: is there a chance of a visible aurora tonight or tomorrow
 * night? Compute both nights, drop the NONE ones; an empty `nights` array hides every aurora
 * surface (Today rail card, Outlook card, Outlook glance tile).
 */
export function auroraOutlook(
  bands: AuroraBand[],
  daily: DayPeriod[],
  hourly: HourPeriod[],
  latitude: number,
  longitude: number,
  zone: string | null,
  nowMs = Date.now(),
): AuroraOutlook {
  const magLat = geomagneticLatitude(latitude, longitude);
  if (bands.length === 0 || daily.length === 0) return { magLat, southern: magLat < 0, nights: [] };
  const today = daily[0].date; // the NWS daily list starts at the place's today
  const nights = [today, addDays(today, 1)]
    .map((date) => nightReport(date, daily, hourly, bands, magLat, zone, nowMs))
    .filter((n): n is AuroraNightReport => n != null && n.view !== "NONE");
  return { magLat, southern: magLat < 0, nights };
}

/** HazardSections.kt horizon(): the southern-horizon swap for southern-hemisphere places. */
export function viewLabel(view: AuroraView, southern: boolean): string {
  return southern && view === "HORIZON" ? "Low on the southern horizon" : VIEW_LABELS[view];
}

/** HazardSections.kt stormScale(): NOAA's G scale wording for a Kp peak. */
export function stormScale(kp: number): string | null {
  if (kp >= 9.0) return "G5 extreme storm";
  if (kp >= 8.0) return "G4 severe storm";
  if (kp >= 7.0) return "G3 strong storm";
  if (kp >= 6.0) return "G2 moderate storm";
  if (kp >= 5.0) return "G1 minor storm";
  return null;
}

/**
 * AuroraView ordering for "pick the best night" (Kotlin compares enum ordinals):
 * NONE < CAMERA < HORIZON < OVERHEAD.
 */
export const viewRank: Record<AuroraView, number> = { NONE: 0, CAMERA: 1, HORIZON: 2, OVERHEAD: 3 };
