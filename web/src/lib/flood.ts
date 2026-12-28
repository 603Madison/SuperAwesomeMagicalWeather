// Flood risk for a forecast day — a faithful port of core/.../outlook/FloodRisk.kt (the third
// neighbour on the storm card's risk-chip row). Numbers, thresholds, ramps and the longest-name
// alert floors follow the Kotlin case for case; golden vectors live in docs/models/storm-v2-vectors.json
// ("flood" array) and web/test/storm-v2.test.mjs asserts this port against them.
//
// Units: the contract is metric throughout (docs/server-api.md). The mobile model carries snow
// depth in mm; the contract sends cm, so day.snowMm below is snowCm × 10 — the same physical
// amount, labelled the Kotlin's way (the hazards.ts port makes the same note for the outage model).

import type { DayPeriod, HistoryResponse, HourPeriod, WeatherAlertItem } from "./types";
import type { OutageLevel } from "./hazards";
import { ramp } from "./closures";
import { wallMs, wallToEpoch } from "./time";

export type FloodFactorKind =
  | "ALERT" | "RAIN_TOTAL" | "RAIN_RATE" | "ANTECEDENT" | "FROZEN_RUNOFF" | "RIVER_RISING";

/** FloodFactor.Kind — same order; factors are pushed in scoring order, not sorted. */
export interface FloodFactor {
  kind: FloodFactorKind;
  /** Metric input as the Kotlin carries it (mm; the FROZEN_RUNOFF average high is °C, river m). */
  value: number | null;
  detail: string | null;
}

export interface FloodRisk {
  /** Reuses the outage ladder's four rungs and colors (Models.kt OutageLevel). */
  level: OutageLevel;
  score: number;
  factors: FloodFactor[];
  /** The flood-series alert event, when one drove the answer (chips quote it). */
  alertEvent: string | null;
  hasRisk: boolean;
}

/**
 * FloodRiskModel.ALERT_FLOORS — matched LONGEST NAME FIRST (2026-12-28 review, as the Kotlin):
 * the old first-match table put "Flood Warning"/"Flood Watch" ahead of the coastal rows, so a
 * Coastal Flood Warning floored at 85 instead of 70. "Coastal Flood Message" is gone (not an NWS
 * product). Kept in the Kotlin's insertion order: the stable sort below breaks length ties the
 * same way sortedByDescending does.
 */
export const ALERT_FLOORS: [string, number][] = [
  ["Flash Flood Warning", 90],
  ["Flood Warning", 85], // also legacy River Flood / Urban & Small Stream / Areal variants
  ["Tsunami Warning", 95],
  // 2026-12-25 recalibration (owner: "too sensitive again"): Watches promise POSSIBILITY, so
  // they floor like an Advisory does — ELEVATED alone — and the rain itself, capped below the
  // warning rung, carries a wet Watch day up to HIGH. (Port of FloodRiskModel.ALERT_FLOORS.)
  ["Flash Flood Watch", 40],
  ["Flood Watch", 40],
  ["Tsunami Watch", 40],
  ["Tsunami Advisory", 40],
  ["Coastal Flood Warning", 70],
  ["Lakeshore Flood Warning", 70],
  ["Coastal Flood Watch", 35],
  ["Lakeshore Flood Watch", 35],
  ["Coastal Flood Advisory", 35],
  ["Lakeshore Flood Advisory", 35],
  ["Flood Advisory", 40],
  ["Hydrologic Outlook", 25],
];

const FLOORS_LONGEST_FIRST = [...ALERT_FLOORS].sort((a, b) => b[0].length - a[0].length);

/** FloodRiskModel.floorFor — the floor for an NWS event name, or null when it is not a flood product. */
export function floodFloorFor(event: string): number | null {
  const lower = event.toLowerCase();
  return FLOORS_LONGEST_FIRST.find(([name]) => lower.includes(name.toLowerCase()))?.[1] ?? null;
}

/**
 * FloodRiskModel.estimate for one forecast day. The app's day window is the GridData 06:00→06:00
 * local day (same window the outage port reads); alerts overlap it with absolute timestamps,
 * hours and history with the contract's place-wall strings and dates.
 *
 * [riverChange6hM]: 6-hour stage change of the nearest USGS gauge within ~15 km, if any
 * (nearestRiverChange below). Optional by design — absence never changes the other terms.
 */
export function estimateFloodRisk(
  day: DayPeriod,
  hours: HourPeriod[],
  history: HistoryResponse | null,
  alerts: WeatherAlertItem[],
  zone: string | null,
  riverChange6hM: number | null = null,
): FloodRisk {
  const factors: FloodFactor[] = [];

  // 1) Official products dominate: the highest floor among alerts overlapping the day.
  const from = wallToEpoch(`${day.date}T06:00`, zone);
  const to = from + 24 * 3_600_000;
  let alertFloor = 0;
  let alertEvent: string | null = null;
  for (const alert of alerts) {
    const startStr = alert.onset ?? alert.effective ?? alert.sent;
    const endStr = alert.ends ?? alert.expires;
    if (!startStr || !endStr) continue;
    const start = new Date(startStr).getTime();
    const end = new Date(endStr).getTime();
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    if (!(end > from) || !(start < to)) continue;
    const floor = floodFloorFor(alert.event);
    if (floor == null || floor <= alertFloor) continue;
    alertFloor = floor;
    alertEvent = alert.event;
  }
  if (alertFloor > 0) factors.push({ kind: "ALERT", value: alertFloor, detail: alertEvent });
  // The score starts from the WATER story; the product joins as a floor at the end (see the
  // 2026-12-25 note before the level mapping) — never stacked on top of the rain it warns about.
  let score = 0;

  // 2) Rain amount and the heaviest hour.
  const total = day.precipMm ?? 0;
  if (total >= 25) {
    score += ramp(total, [[25, 15], [50, 35], [75, 60], [100, 80]]);
    factors.push({ kind: "RAIN_TOTAL", value: total, detail: null });
  }
  const dayHours = hours.filter((h) => wallMs(h.start) >= from && wallMs(h.start) < to);
  const worstHour = dayHours.reduce((m, h) => Math.max(m, h.precipMm ?? 0), 0);
  if (worstHour >= 12) {
    score += worstHour >= 25 ? 30 : 15;
    factors.push({ kind: "RAIN_RATE", value: worstHour, detail: null });
  }

  // 3) How full the ground already is (seven days ending before this one).
  const prior = (history?.days ?? [])
    .filter((d) => d.date < day.date)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 7);
  if (prior.length >= 4) { // thin history (fresh install, sparse ACIS) stays silent
    const antecedent = prior.reduce((s, d) => s + (d.precipMm ?? 0), 0);
    if (antecedent >= 75 && total > 0) {
      // Multiply the rain's own contribution AND add a floor: 20 mm onto ground that cannot
      // drink anymore floods, even though 20 mm onto a drought would not.
      score = antecedent >= 120 ? score * 1.5 + 20 : score * 1.25 + 10;
      factors.push({ kind: "ANTECEDENT", value: antecedent, detail: null });
    }
    const highs = prior.map((d) => d.maxTC).filter((t): t is number => t != null);
    const coldWeek = highs.length
      ? highs.reduce((s, t) => s + t, 0) / highs.length
      : Number.NaN;
    if (Number.isFinite(coldWeek) && coldWeek <= 0 && total >= 10 && (day.snowCm ?? 0) * 10 < total * 5) {
      // Rain, not snow, onto a frozen week: runoff without the soak-in credit.
      score += 10;
      factors.push({ kind: "FROZEN_RUNOFF", value: coldWeek, detail: null });
    }
  }

  // 4) Optional riverine signal from a nearby gauge.
  if (riverChange6hM != null) {
    if (riverChange6hM >= 0.6) {
      score += 25;
      factors.push({ kind: "RIVER_RISING", value: riverChange6hM, detail: null });
    } else if (riverChange6hM >= 0.3) {
      score += 15;
      factors.push({ kind: "RIVER_RISING", value: riverChange6hM, detail: null });
    }
  }

  // 2026-12-25 (owner, the day after the Portsmouth chip-day fix): a product is an AUTHORITY,
  // not an extra rain gauge. The alert FLOORS the water story rather than summing with it, and
  // the top rung belongs to the products (or a gauge) that say water is actually coming over
  // banks — a Watch with three inches reads HIGH, a Warning reads VERY_HIGH. Verbatim port of
  // FloodRiskModel.estimate's tail.
  score = Math.max(score, alertFloor);
  const severe = alertFloor >= 70 || (riverChange6hM ?? 0) >= 0.6;
  if (!severe && score > 69) score = 69;

  const s = Math.min(Math.max(Math.round(score), 0), 100);
  const level: OutageLevel = s >= 70 ? "VERY_HIGH" : s >= 45 ? "HIGH" : s >= 30 ? "ELEVATED" : "LOW";
  return { level, score: s, factors, alertEvent, hasRisk: factors.length > 0 };
}

/**
 * The chip's visibility rule (issue follow-up): show it when the score is ELEVATED-or-worse or
 * an official flood product drove the answer; a lone explanatory factor never raises a chip.
 */
export const floodVisible = (risk: FloodRisk): boolean => risk.score >= 30 || risk.alertEvent != null;

/**
 * The /api/rivers input: the nearest gauge's 6-hour stage change within 15 km, or null. The docs
 * sort gages by distance but the port re-checks — a stale slice ordering must not pick a far gage.
 */
export function nearestRiverChange(
  gages: { distanceKm: number; stageChange6hM: number | null }[],
): number | null {
  const near = [...gages]
    .filter((g) => g.stageChange6hM != null && g.distanceKm <= 15)
    .sort((a, b) => a.distanceKm - b.distanceKm)[0];
  return near?.stageChange6hM ?? null;
}
