// Drive-ability: is the road you'd drive on right now safe, marginal, or a reason to stay home?
// A faithful port of core/src/commonMain/kotlin/app/northvane/core/outlook/DriveAbility.kt
// (issue #26). Same ladder, same thresholds, same reason ordering; the contract
// lives in docs/models/storm-v2-vectors.json, asserted by BOTH suites.
// The verdict SENTENCES are wording, so they mirror StormV2Text/DriveAbility in lib/stormtext.ts.
//
// WHY (units): snow enters as contract cm (`HourPeriod.snowCm`) where the Kotlin divides its mm
// depth by 10 — identical amounts. Rain/liquid is mm, wind km/h, temperature °C. Hour times are
// place-wall strings ("YYYY-MM-DDTHH:MM", HourPeriod.start); they are resolved to absolute
// instants with lib/time's wallToEpoch(zone), mirroring the Kotlin's Instant comparisons
// (start inclusive, end exclusive) for the window roll-ups.

import { addDays, wallToEpoch } from "./time";

/** The 0–4 ladder; DRIVE_ORDER's index is the Kotlin enum's ordinal. */
export type DriveLevel = "GOOD" | "WATCH" | "CAUTION" | "POOR" | "STAY_HOME";

export const DRIVE_ORDER: readonly DriveLevel[] = ["GOOD", "WATCH", "CAUTION", "POOR", "STAY_HOME"];
export const driveRank: Record<DriveLevel, number> = { GOOD: 0, WATCH: 1, CAUTION: 2, POOR: 3, STAY_HOME: 4 };

/** DriveLevel(label) on the enum — the chip/pill wording. */
export const DRIVE_LABELS: Record<DriveLevel, string> = {
  GOOD: "Good to drive",
  WATCH: "Drive with attention",
  CAUTION: "Poor roads: allow time",
  POOR: "Bad: avoid if you can",
  STAY_HOME: "Stay home",
};

export type DriveReasonKind =
  | "ICE_ON_ROAD"
  | "SNOW_COVERED"
  | "SNOW_FALLING"
  | "HEAVY_RATE"
  | "SLUSH"
  | "FREEZE_AFTER_RAIN"
  | "BLOWING_SNOW"
  | "DEEP_RECENT_SNOW"
  | "WET";

/** What pushed an hour or a window down the ladder; [value] metric (cm, mm, °C, km/h). */
export interface DriveReason {
  kind: DriveReasonKind;
  value: number | null;
}

/** One hour's road state: the strip the UI draws, and the input to the window roll-ups. */
export interface DriveHour {
  /** The hour's place-wall start, verbatim from HourPeriod.start. */
  start: string;
  level: DriveLevel;
  reasons: DriveReason[];
}

export type DriveWindowName = "MORNING" | "EVENING" | "TONIGHT";

/** A commute window (or "tonight") with its worst hour and the reasons behind it. */
export interface DriveWindow {
  name: DriveWindowName;
  level: DriveLevel;
  /** The worst hour's place-wall start; null when the window has no hours. */
  worstAt: string | null;
  reasons: DriveReason[];
}

export interface DriveReport {
  /** The report's local day, "YYYY-MM-DD". */
  day: string;
  hours: DriveHour[];
  windows: DriveWindow[];
}

/** The hour fields DriveAbility reads — HourPeriod satisfies this shape. */
export interface DriveHourInput {
  start: string;
  snowCm: number | null;
  iceMm: number | null;
  /** Liquid for the hour (HourPeriod.precipMm). WHY: the vectors' harness feeds the model
   * `rain + snow/10` because NWS quantitativePrecipitation is liquid-including-snow; the web
   * contract's precipMm carries the same meaning, so it passes straight through. */
  precipMm: number | null;
  temperatureC: number | null;
  windGustKph: number | null;
}

/** Kotlin's maxByOrNull { ordinal } — the FIRST maximum wins (ties keep the earlier window). */
export function worstLevel<T>(items: T[], rank: (item: T) => number): T | null {
  let best: T | null = null;
  let bestRank = -Infinity;
  for (const item of items) {
    const r = rank(item);
    if (r > bestRank) {
      bestRank = r;
      best = item;
    }
  }
  return best;
}

/** DriveAbility.forHour — road state for one hour; [snowCoveredCm] is standing snow on roads. */
export function driveForHour(h: DriveHourInput, snowCoveredCm: number): DriveLevel {
  return reasonsFor(h, snowCoveredCm).level;
}

/** DriveAbility.hourly — the full hour strip plus the standing-snow ledger that drives it. */
export function driveHourly(hours: DriveHourInput[]): DriveHour[] {
  let standing = 0; // cm on the roads, melted away near/below freezing thresholds below
  return hours.map((h) => {
    const snowCm = h.snowCm ?? 0;
    const { level, reasons } = reasonsFor(h, standing);
    // Snow accumulates while it falls cold; a warm hour melts the deck (the app's
    // slush-then-clear behaviour: melt credit only when air is at or above 1 °C).
    standing += h.temperatureC != null && h.temperatureC >= 1 ? -Math.max(snowCm * 2, 1) : snowCm;
    if (standing < 0) standing = 0;
    return { start: h.start, level, reasons };
  });
}

/** DriveAbility.windows — roll the strip up into the three windows a person plans around. */
export function driveWindows(day: string, strip: DriveHour[], zone: string | null): DriveWindow[] {
  const morning = pickWindow("MORNING", `${day}T06:30`, `${day}T08:30`, zone, strip);
  const evening = pickWindow("EVENING", `${day}T15:00`, `${day}T18:00`, zone, strip);
  const tonight = pickWindow("TONIGHT", `${day}T21:00`, `${addDays(day, 1)}T00:00`, zone, strip);
  return [morning, evening, tonight].filter((w): w is DriveWindow => w != null);
}

/** DriveAbility.report — full report for a place-day. */
export function driveReport(day: string, hours: DriveHourInput[], zone: string | null): DriveReport {
  const strip = driveHourly(hours);
  return { day, hours: strip, windows: driveWindows(day, strip, zone) };
}

/**
 * DriveAbility.forDay — the report the apps show for [day]: the strip holds only [day]'s own
 * hours, but the standing-snow ledger starts at 18:00 the evening before (the same pile start
 * as closures.ts), so 20 cm falling 6–11 PM still covers the morning commute's roads. [hours]
 * may be the whole forecast; null when [day] has no hours.
 */
export function driveForDay(day: string, hours: DriveHourInput[], zone: string | null): DriveReport | null {
  const ledgerStart = wallToEpoch(`${addDays(day, -1)}T18:00`, zone);
  const dayStart = wallToEpoch(`${day}T00:00`, zone);
  const dayEnd = wallToEpoch(`${addDays(day, 1)}T00:00`, zone);
  const span = hours
    .map((h) => ({ h, t: wallToEpoch(h.start, zone) }))
    .filter(({ t }) => t >= ledgerStart && t < dayEnd)
    .sort((a, b) => a.t - b.t); // stable, like sortedBy
  const ledger = driveHourly(span.map(({ h }) => h));
  const strip = ledger.filter((_, i) => span[i].t >= dayStart);
  if (strip.length === 0) return null;
  return { day, hours: strip, windows: driveWindows(day, strip, zone) };
}

/** DriveAbility.window(...) — one roll-up window, or null when the strip has no hours in it. */
function pickWindow(
  name: DriveWindowName,
  fromWall: string,
  toWall: string,
  zone: string | null,
  strip: DriveHour[],
): DriveWindow | null {
  const start = wallToEpoch(fromWall, zone);
  const end = wallToEpoch(toWall, zone);
  const inside = strip.filter((h) => {
    const t = wallToEpoch(h.start, zone);
    return t >= start && t < end;
  });
  if (inside.length === 0) return null;
  const worst = worstLevel(inside, (h) => driveRank[h.level])!;
  const seen = new Set<DriveReasonKind>();
  const reasons: DriveReason[] = [];
  for (const h of inside.filter((x) => x.level === worst.level)) {
    for (const r of h.reasons) {
      if (seen.has(r.kind)) continue;
      seen.add(r.kind);
      reasons.push(r);
    }
  }
  return { name, level: worst.level, worstAt: worst.start, reasons };
}

/** DriveAbility.reasonsFor — what pushed one hour down the ladder, in the Kotlin's order. */
function reasonsFor(h: DriveHourInput, standingCm: number): { level: DriveLevel; reasons: DriveReason[] } {
  const reasons: DriveReason[] = [];
  let level: DriveLevel = "GOOD";
  const snowCm = h.snowCm ?? 0;
  const iceMm = h.iceMm ?? 0;
  const liquid = h.precipMm ?? 0;
  const temp = h.temperatureC;
  const gust = h.windGustKph;

  const atLeast = (l: DriveLevel) => {
    if (driveRank[l] > driveRank[level]) level = l;
  };

  // Glaze is the worst surface there is.
  if (iceMm >= 4) {
    reasons.push({ kind: "ICE_ON_ROAD", value: iceMm });
    atLeast("STAY_HOME");
  } else if (iceMm >= 0.5) {
    reasons.push({ kind: "ICE_ON_ROAD", value: iceMm });
    atLeast("POOR");
  } else if (iceMm > 0) {
    reasons.push({ kind: "ICE_ON_ROAD", value: iceMm });
    atLeast("CAUTION");
  }
  // A snowpack already down, plus more falling, is plow-queue arithmetic.
  if (standingCm >= 15 && snowCm > 0) {
    reasons.push({ kind: "DEEP_RECENT_SNOW", value: standingCm });
    atLeast("STAY_HOME");
  } else if (standingCm >= 2.5 && snowCm > 0) {
    reasons.push({ kind: "SNOW_COVERED", value: standingCm });
    atLeast("CAUTION");
  } else if (standingCm >= 2.5) {
    reasons.push({ kind: "SNOW_COVERED", value: standingCm });
    atLeast("WATCH");
  }
  // Falling rate: 5 cm/h overwhelms plows outright; 1.3 cm/h keeps them behind.
  if (snowCm >= 5) {
    reasons.push({ kind: "HEAVY_RATE", value: snowCm });
    atLeast("STAY_HOME");
  } else if (snowCm >= 1.3) {
    reasons.push({ kind: "SNOW_FALLING", value: snowCm });
    atLeast("POOR");
  } else if (snowCm > 0) {
    reasons.push({ kind: "SNOW_FALLING", value: snowCm });
    atLeast("CAUTION");
  }
  // Slush: snow falling into near-freezing air, or a warm deck under snow.
  if (snowCm > 0 && temp != null && temp >= 0 && temp <= 2) {
    reasons.push({ kind: "SLUSH", value: temp });
    atLeast("CAUTION");
  }
  // Rain then freeze: wet road with the air about to be (or already) at/below freezing.
  // The old 1–2 °C gap let near-freezing rain through as "fine".
  if (liquid >= 0.1 && temp != null && temp <= 2) {
    reasons.push({ kind: "FREEZE_AFTER_RAIN", value: temp });
    atLeast("WATCH");
  } else if (liquid >= 0.1) {
    reasons.push({ kind: "WET", value: liquid });
    atLeast("GOOD");
  }
  // Blowing snow: wind over an existing pack cuts visibility and drifts roads shut.
  if (standingCm >= 2.5 && gust != null && gust >= 55) {
    reasons.push({ kind: "BLOWING_SNOW", value: gust });
    atLeast("POOR");
  } else if (standingCm >= 2.5 && gust != null && gust >= 40) {
    reasons.push({ kind: "BLOWING_SNOW", value: gust });
    atLeast("CAUTION");
  }
  return { level, reasons };
}
