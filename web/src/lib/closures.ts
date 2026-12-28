// Closure likelihood for a morning (schools/work and stores/deliveries), a faithful port of
// core/src/commonMain/kotlin/app/northvane/core/outlook/Closures.kt (issue #26).
// Same thresholds, same factor ordering, same banding: every number and branch below mirrors the
// Kotlin line for line, and docs/models/storm-v2-vectors.json pins the whole
// contract — core's StormV2VectorsTest and web/test/storm-v2.test.mjs both assert against it.
//
// WHY (units): the vectors' hourly inputs are snow DEPTH in cm (docs/server-api.md /api/forecast
// sends `snowCm`); the Kotlin model carries that depth as mm and divides by 10 everywhere
// (`h.snowMm / 10.0`). This port works in cm directly — the same physical amounts, one multiply
// fewer. Ice stays mm, temperature °C, wind km/h, exactly as the contract sends them.

import { levelRank, type Likelihood, type OutageFactorKind, type OutageLevel } from "./hazards";
import { addDays, wallToEpoch } from "./time";

/** Which doors we are predicting (ClosureTier). */
export type ClosureTier = "SCHOOL" | "STORES";

/** Result bands; the same ladder reads differently per tier (lib/stormtext.ts words them). */
export type ClosureBand = "NONE" | "POSSIBLE" | "LIKELY" | "SHUT";

export type ClosureFactorKind =
  | "SNOW_BY_COMMUTE"
  | "SNOW_IN_COMMUTE"
  | "BLACK_ICE"
  | "ICE"
  | "COMMUTE_TEMP"
  | "OVERNIGHT_PEAK"
  | "EARLY_END"
  | "STORES_SNOW"
  | "BACK_TO_BACK"
  | "OUTAGE";

/**
 * One input that moved a closure score; [value] is metric (cm, mm, °C, km/h). [likelihood] is
 * set on BLACK_ICE only, so the why-line can say "likely" or "possible" truthfully.
 */
export interface ClosureFactor {
  kind: ClosureFactorKind;
  value: number | null;
  likelihood?: Likelihood | null;
}

export interface ClosureRisk {
  tier: ClosureTier;
  score: number;
  band: ClosureBand;
  factors: ClosureFactor[];
}

/** ClosureRisk.visible: below this the card is hidden entirely — no story, no banner. */
export const closureVisible = (risk: ClosureRisk): boolean => risk.score >= 30;

// The Kotlin reads DailyForecast / HourlyForecast / MorningIce / OutageRisk; these minimal
// structural shapes are the contract types' (types.ts) fields the model actually touches, so
// DayPeriod, HourPeriod, MorningIce and OutageRisk satisfy them directly — and the vector runner
// can rebuild scenario inputs without fake icons/conditions.

export interface ClosureDay {
  /** Local date, "YYYY-MM-DD". */
  date: string;
  /** DailyForecast.precipitationChance, 0–100 (DayPeriod.pop). */
  pop: number | null;
}

export interface ClosureHour {
  /** Hour start as place-wall time, "YYYY-MM-DDTHH:MM" (HourPeriod.start). */
  start: string;
  /** Snowfall DEPTH in cm for the hour (HourPeriod.snowCm — see the units note above). */
  snowCm: number | null;
  iceMm: number | null;
  temperatureC: number | null;
  windSpeedKph: number | null;
}

/** A neighbouring day for the back-to-back rule; the model only reads these two fields. */
export interface ClosureNeighbor {
  /** DayPeriod.snowCm — the Kotlin's snowMm ≥ 50 mm reads as cm ≥ 5 here (WHY-units note above). */
  snowCm: number | null;
  iceMm: number | null;
}

/** MorningIce (lib/hazards.ts) — Closures only reads blackIce. */
export interface ClosureMorning {
  blackIce: Likelihood | null;
}

/** OutageRisk (lib/hazards.ts) — Closures only reads the level. */
export interface ClosureOutage {
  level: OutageLevel;
  /** OutageEstimator's causes; the stores term only stands when one is ice/snow weight
   * (owner 2026-12-28: gusts must not close anything, not even by proxy). */
  factors?: { kind: OutageFactorKind }[];
}

/** Closures.school — the school/government call for [day]'s morning. */
export function schoolRisk(
  day: ClosureDay,
  hours: ClosureHour[],
  morning: ClosureMorning | null,
  zone: string | null,
): ClosureRisk {
  const facts = commuteFacts(day, hours, zone);
  const factors: ClosureFactor[] = [];
  let score = 0;

  // Snow standing on roads by the commute drives district calls first.
  if (facts.snowByCommuteCm >= 2.5) {
    score += ramp(facts.snowByCommuteCm, [[2.5, 15], [8, 45], [15, 75], [25, 95]]);
    factors.push({ kind: "SNOW_BY_COMMUTE", value: facts.snowByCommuteCm });
  }
  // Falling snow during the commute hour or two: buses crawl, runs get cut.
  if (facts.snowInCommuteCm >= 3) {
    score += 20;
    factors.push({ kind: "SNOW_IN_COMMUTE", value: facts.snowInCommuteCm });
  } else if (facts.snowInCommuteCm >= 1.5) {
    score += 10;
    factors.push({ kind: "SNOW_IN_COMMUTE", value: facts.snowInCommuteCm });
  }
  // Recalibrated 2026-12-26 with core/Closures.kt: bare black ice is a delay story at most
  // (floor 45, no bonus), and "possible" ice barely nudges — the card must not cascade.
  if (morning?.blackIce === "likely") {
    score = Math.max(score, 45);
    factors.push({ kind: "BLACK_ICE", value: null, likelihood: "likely" });
  } else if (morning?.blackIce === "possible") {
    score += 12;
    factors.push({ kind: "BLACK_ICE", value: null, likelihood: "possible" });
  }
  if (facts.iceMm >= 2.5) {
    score = Math.max(score, 70);
    factors.push({ kind: "ICE", value: facts.iceMm });
  }
  // A melting commute shrinks a plowable event; deep cold keeps roads bad and buses grounded.
  const temp = facts.commuteTempC;
  if (temp != null && score > 0) {
    if (temp >= -1) {
      score *= 0.7;
      factors.push({ kind: "COMMUTE_TEMP", value: temp });
    } else if (temp <= -18) {
      score += 10;
      factors.push({ kind: "COMMUTE_TEMP", value: temp });
    }
  }
  if (facts.peakInOvernightWindow) {
    score *= 1.15; // peaking 4–9 AM lands squarely on the plow queue
    factors.push({ kind: "OVERNIGHT_PEAK", value: null });
  } else if (facts.overByDawn && facts.snowByCommuteCm < 8) {
    score *= 0.7; // done before dawn: roads drain or get treated first
    factors.push({ kind: "EARLY_END", value: null });
  }
  // 2026-12-28 (owner: "gusts should not cause delays and closings"): wind left the closure
  // model entirely — schools close for snow and ice, not drafts. Mirrors Closures.kt.
  // Low confidence in the precipitation itself softens the call, like the app's ranges.
  const chance = day.pop;
  if (chance != null && chance < 60) score *= 0.5 + chance / 120;

  // roundToInt().coerceIn(0, 100): Math.round ties up exactly like Kotlin's roundToInt.
  const s = Math.min(Math.max(Math.round(score), 0), 100);
  return { tier: "SCHOOL", score: s, band: bandFor(s), factors };
}

/** Closures.stores — the grocery/big-box/fast-food call for [day]'s morning and day. */
export function storesRisk(
  day: ClosureDay,
  hours: ClosureHour[],
  adjacent: ClosureNeighbor[],
  outage: ClosureOutage | null,
  morning: ClosureMorning | null,
  zone: string | null,
): ClosureRisk {
  const facts = commuteFacts(day, hours, zone);
  const factors: ClosureFactor[] = [];
  let score = 0;

  const depth = facts.snowByCommuteCm + facts.snowInCommuteCm;
  if (depth >= 10) {
    score += ramp(depth, [[10, 20], [20, 55], [30, 85]]);
    factors.push({ kind: "STORES_SNOW", value: depth });
  }
  if (facts.iceMm >= 6) {
    score = Math.max(score, 60); // glaze shuts parking lots and deliveries outright
    factors.push({ kind: "ICE", value: facts.iceMm });
  } else if (morning?.blackIce != null && depth >= 5) {
    score += 15;
    factors.push({ kind: "BLACK_ICE", value: null, likelihood: morning.blackIce });
  }
  // Back-to-back storm days: lots and doorways never get fully cleared between them.
  // (Kotlin: snowMm ≥ 50 → cm ≥ 5 here; iceMm ≥ 2 stays mm.)
  const neighborHeavy = adjacent.some((d) => (d.snowCm ?? 0) >= 5 || (d.iceMm ?? 0) >= 2);
  if (neighborHeavy && depth >= 5) {
    score *= 1.1;
    factors.push({ kind: "BACK_TO_BACK", value: null });
  }
  if (outage != null && levelRank[outage.level] >= levelRank.HIGH &&
    // 2026-12-28 (owner): gust-driven outages must not close stores either — the outage term
    // stands only when the outage model's own factors say the cause is weight on the lines.
    (outage.factors ?? []).some((x) => x.kind === "ice" || x.kind === "wet_snow" || x.kind === "snow")
  ) {
    score += 15; // staff can't get in; registers need power
    factors.push({ kind: "OUTAGE", value: null });
  }
  const s = Math.min(Math.max(Math.round(score), 0), 100);
  return { tier: "STORES", score: s, band: bandFor(s), factors };
}

/** Closures.bandFor — the same band ladder for both tiers; the UI words them differently. */
export function bandFor(s: number): ClosureBand {
  if (s >= 70) return "SHUT";
  if (s >= 45) return "LIKELY";
  if (s >= 30) return "POSSIBLE";
  return "NONE";
}

/** Closures.ramp — piecewise-linear, the OutageEstimator's helper. */
export function ramp(x: number, points: [number, number][]): number {
  if (points.length === 0 || x < points[0][0]) return 0;
  if (x >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

export interface CommuteFacts {
  snowByCommuteCm: number;
  snowInCommuteCm: number;
  iceMm: number;
  commuteTempC: number | null;
  peakInOvernightWindow: boolean;
  overByDawn: boolean;
}

/**
 * CommuteFacts.of — the morning facts both tiers read, computed once from the hours in the
 * place's zone. All boundaries are absolute instants (wallToEpoch on the place-wall strings),
 * like the Kotlin's atZone(zone).toInstant() calls; window inclusivity mirrors it exactly:
 * the pile window is [18:00 prev, 07:00), the commute is [06:30, 08:30), the ice sum is
 * [18:00 prev, 08:30] (its far end inclusive), the peak window is [04:00, 09:00).
 *
 * Every fact is read inside ONE morning's window — 18:00 the evening before through 08:30 — so
 * another day's snow, even in the same hour list, never moves it (2026-12-28 review: a separate
 * snow three days later cancelled this morning's EARLY_END, and OVERNIGHT_PEAK only fired for
 * the week's heaviest hour).
 */
export function commuteFacts(day: ClosureDay, hours: ClosureHour[], zone: string | null): CommuteFacts {
  const prevDate = addDays(day.date, -1);
  const pileStart = wallToEpoch(`${prevDate}T18:00`, zone);
  const pileEnd = wallToEpoch(`${day.date}T07:00`, zone);
  const windowStart = wallToEpoch(`${day.date}T06:30`, zone);
  const windowEnd = wallToEpoch(`${day.date}T08:30`, zone);
  const dawn = wallToEpoch(`${day.date}T05:00`, zone);
  const peakFrom = wallToEpoch(`${day.date}T04:00`, zone);
  const peakTo = wallToEpoch(`${day.date}T09:00`, zone);

  let by = 0;
  let inWindow = 0;
  let ice = 0;
  let coldest: number | null = null;
  let peakAt: number | null = null;
  let peakCm = 0;
  let lastFalling: number | null = null;
  for (const h of hours) {
    const t = wallToEpoch(h.start, zone);
    const inMorning = t >= pileStart && t <= windowEnd;
    const snowCm = h.snowCm ?? 0; // contract cm = Kotlin snowMm / 10 (see the units note)
    if (t >= pileStart && t < pileEnd) by += snowCm;
    if (t >= windowStart && t < windowEnd) {
      inWindow += snowCm;
      if (h.temperatureC != null) coldest = coldest == null || h.temperatureC < coldest ? h.temperatureC : coldest;
    }
    if (inMorning) ice += h.iceMm ?? 0;
    if (inMorning && snowCm > 0 && snowCm > peakCm) {
      peakCm = snowCm;
      peakAt = t;
    }
    if (inMorning && (snowCm > 0 || (h.iceMm ?? 0) > 0)) lastFalling = t;
  }
  const overnightPeak = peakAt != null && peakAt >= peakFrom && peakAt < peakTo;
  // 2026-12-28 (Closures.kt): a morning with no snow or ice at all used to count as "over by
  // dawn", so a dry black-ice morning got EARLY_END (×0.7). Only a storm that actually fell this
  // morning can finish early.
  const overByDawn = lastFalling != null && lastFalling < dawn;
  return {
    snowByCommuteCm: by,
    snowInCommuteCm: inWindow,
    iceMm: ice,
    commuteTempC: coldest,
    peakInOvernightWindow: overnightPeak,
    overByDawn,
  };
}
