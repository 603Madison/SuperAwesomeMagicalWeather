// Every user-facing string on the storm-v2 surfaces (issue #26), mirrored line for line from
// core/src/commonMain/kotlin/app/northvane/core/outlook/StormV2Text.kt (commit 7ce343a) — the
// phone and the web must read the SAME wording, so web/test/storm-v2.test.mjs asserts this whole
// file against a hardcoded snapshot of the Kotlin literals; wording drift fails CI. The verdict
// sentences in the second section mirror DriveAbility.kt (verdict + windowName) for the same
// reason. Numbers arrive through the platform Formatter (lib/units.ts) and slot into templates,
// exactly as the Kotlin object's doc asks.

import type { Formatter } from "./units";
import type { ClosureBand, ClosureFactor, ClosureFactorKind, ClosureRisk } from "./closures";
import type { DriveLevel, DriveReason, DriveReasonKind, DriveWindow, DriveWindowName } from "./drive";
import type { FloodFactor, FloodFactorKind, FloodRisk } from "./flood";

// ---------- StormV2Text.kt, verbatim ----------

/** Row titles for the two closure tiers. */
export const CLOSURE_SCHOOL_TITLE = "School & work";
export const CLOSURE_STORES_TITLE = "Stores & deliveries";

/** StormV2Text.schoolBand — Tier A: schools, government, offices. */
export function schoolBand(band: "NONE" | "POSSIBLE" | "LIKELY" | "SHUT"): string {
  switch (band) {
    case "NONE": return "Open";
    case "POSSIBLE": return "Delays possible";
    case "LIKELY": return "Likely delay or early release";
    case "SHUT": return "Closures likely";
  }
}

/** StormV2Text.storesBand — Tier B: grocery, big-box, fast food. */
export function storesBand(band: "NONE" | "POSSIBLE" | "LIKELY" | "SHUT"): string {
  switch (band) {
    case "NONE": return "Open as usual";
    case "POSSIBLE": return "Some reduced hours";
    case "LIKELY": return "Reduced hours likely, some closed";
    case "SHUT": return "Many closed";
  }
}

/** StormV2Text.closureFactor — why a closure tier scored the way it did; one short line per kind. */
export function closureFactor(kind: ClosureFactorKind): string {
  switch (kind) {
    case "SNOW_BY_COMMUTE": return "snow on the roads by the morning commute";
    case "SNOW_IN_COMMUTE": return "snow falling during the commute";
    case "BLACK_ICE": return "black ice likely on untreated roads";
    case "ICE": return "ice glazing the roads";
    case "COMMUTE_TEMP": return "commute temperature softening the event";
    case "OVERNIGHT_PEAK": return "storm peaking while the plow queue builds";
    case "EARLY_END": return "storm finishing before dawn gives roads a head start";
    case "WIND": return "wind slowing or cutting bus runs";
    case "STORES_SNOW": return "deep snow blocking lots and deliveries";
    case "BACK_TO_BACK": return "back-to-back storm days: lots never fully cleared";
    case "OUTAGE": return "a likely power outage keeps staff and registers home";
  }
}

/** StormV2Text.driveWindow — drive-ability window names for the roll-up pills. */
export function driveWindow(name: DriveWindowName): string {
  switch (name) {
    case "MORNING": return "Morning drive";
    case "EVENING": return "Evening drive";
    case "TONIGHT": return "Tonight";
  }
}

/** StormV2Text.driveVerdict — one line under the drive strip, from the worst window. */
export function driveVerdict(level: DriveLevel): string {
  switch (level) {
    case "GOOD": return "Roads looking fine";
    case "WATCH": return "Slippery stretches: leave more distance";
    case "CAUTION": return "Plowable but slow: allow extra time";
    case "POOR": return "Poor roads: avoid driving if you can";
    case "STAY_HOME": return "Stay home if you can";
  }
}

/** StormV2Text.driveReason — one short line per reason kind. */
export function driveReason(kind: DriveReasonKind): string {
  switch (kind) {
    case "ICE_ON_ROAD": return "ice glazing the road";
    case "SNOW_COVERED": return "snow-covered roads";
    case "SNOW_FALLING": return "snow falling faster than plows clear";
    case "HEAVY_RATE": return "snow falling too fast to drive";
    case "SLUSH": return "slush from snow into near-freezing air";
    case "FREEZE_AFTER_RAIN": return "wet roads freezing as temperatures drop";
    case "BLOWING_SNOW": return "wind blowing snow across the roads";
    case "DEEP_RECENT_SNOW": return "deep snow with more coming";
    case "WET": return "wet roads";
  }
}

/** StormV2Text.STORM_TRIGGER_TITLE — the storm card's title (why the card appeared at all). */
export const STORM_TRIGGER_TITLE = "Storm coming";

/** StormV2Text.gustRun — wind-persistence line. Templates slot values in. */
export function gustRun(thresholdLabel: string, hours: number, from: string, to: string): string {
  return `Gusts over ${thresholdLabel}: ${hours} h, ${from}\u2013${to}`;
}

/** StormV2Text.stormWindow — the card's storm-window line. */
export function stormWindow(from: string, to: string): string {
  return `Storm window: ${from} \u2192 ${to}`;
}

/** StormV2Text.floodLevel — flood chip: level line under the "Flood risk" title. */
export function floodLevel(level: "LOW" | "ELEVATED" | "HIGH" | "VERY_HIGH"): string {
  switch (level) {
    case "LOW": return ""; // no chip when there is no story
    case "ELEVATED": return "Flooding possible";
    case "HIGH": return "Flooding likely where water collects";
    case "VERY_HIGH": return "Flooding expected: stay clear of low water";
  }
}

/** StormV2Text.floodReason — one short line per flood factor kind. */
export function floodReason(kind: FloodFactorKind): string {
  switch (kind) {
    case "ALERT": return "a flood product is issued for the area";
    case "RAIN_TOTAL": return "a heavy rain total for the day";
    case "RAIN_RATE": return "rain falling faster than drains can take";
    case "ANTECEDENT": return "the ground already full from last week's rain";
    case "FROZEN_RUNOFF": return "frozen ground shedding rain instead of soaking it in";
    case "RIVER_RISING": return "the nearby river climbing fast";
  }
}

// ---------- DriveAbility.kt wording (verdict sentences + windowName) ----------

/** DriveAbility.windowName — the lowercase phrase the verdict sentences slot in. */
export function driveWindowPhrase(name: DriveWindowName): string {
  switch (name) {
    case "MORNING": return "the morning commute";
    case "EVENING": return "the evening commute";
    case "TONIGHT": return "tonight";
  }
}

/**
 * DriveAbility.verdict — the one-line verdict with the strongest window named. GOOD (and the
 * null the Kotlin returns for "nothing to say") read as null here; the caller falls back to
 * driveVerdict("GOOD") wording only when roads really are fine.
 */
export function driveVerdictAround(level: DriveLevel, name: DriveWindowName): string | null {
  const phrase = driveWindowPhrase(name);
  switch (level) {
    case "GOOD": return null;
    case "WATCH": return `Slippery stretches around ${phrase}: leave more distance`;
    case "CAUTION": return `Plowable but slow around ${phrase}: allow extra time`;
    case "POOR": return `Poor roads ${phrase}: avoid driving if you can`;
    case "STAY_HOME": return `Stay home if you can through ${phrase}`;
  }
}

// ---------- value-composed why-lines (platform glue, not verbatim templates) ----------

/**
 * A closure factor as one why-line: the verbatim phrase, with its unit-formatted value in
 * parentheses when the factor carries one (the Kotlin docs: numbers are formatted by each
 * platform's unit formatter — the phrasing itself is StormV2Text's, verbatim above).
 */
export function closureFactorLine(factor: ClosureFactor, fmt: Formatter): string {
  const phrase = closureFactor(factor.kind);
  const value = formatClosureValue(factor, fmt);
  return value == null ? phrase : `${phrase} (${value})`;
}

/** The same for one drive reason. */
export function driveReasonLine(reason: DriveReason, fmt: Formatter): string {
  const phrase = driveReason(reason.kind);
  if (reason.value == null) return phrase;
  // WHY: the model's metric units per kind, from DriveAbility's own numbers — snow depth in cm,
  // ice/liquid in mm, temperature °C, wind km/h.
  const value =
    reason.kind === "ICE_ON_ROAD" ? fmt.precipitation(reason.value)
      : reason.kind === "WET" ? fmt.precipitation(reason.value)
        : reason.kind === "SNOW_COVERED" || reason.kind === "SNOW_FALLING" || reason.kind === "HEAVY_RATE" || reason.kind === "DEEP_RECENT_SNOW"
          ? fmt.snow(reason.value)
          : reason.kind === "SLUSH" || reason.kind === "FREEZE_AFTER_RAIN"
            ? fmt.temperatureWithUnit(reason.value)
            : fmt.windSpeed(reason.value); // BLOWING_SNOW
  return `${phrase} (${value})`;
}

function formatClosureValue(factor: ClosureFactor, fmt: Formatter): string | null {
  if (factor.value == null) return null;
  switch (factor.kind) {
    case "SNOW_BY_COMMUTE":
    case "SNOW_IN_COMMUTE":
    case "STORES_SNOW":
      return fmt.snow(factor.value);
    case "ICE":
      return fmt.precipitation(factor.value);
    case "COMMUTE_TEMP":
      return fmt.temperatureWithUnit(factor.value);
    case "WIND":
      return fmt.windSpeed(factor.value);
    default:
      return null;
  }
}

/** A closure tier's why-list: one unit-formatted line per factor, in scoring order. */
export function closureWhy(risk: ClosureRisk, fmt: Formatter): string[] {
  return risk.factors.map((f) => closureFactorLine(f, fmt));
}

/** A drive window's why-list: one unit-formatted line per distinct reason. */
export function driveWhy(window: DriveWindow, fmt: Formatter): string[] {
  return window.reasons.map((r) => driveReasonLine(r, fmt));
}

/**
 * StormV2Text.floodReason with its value slotted in (the same platform-glue idiom as
 * closureFactorLine): the verbatim phrase plus the unit-formatted number the factor carries.
 * WHY (units): the flood model's metric units per kind — rain totals/rates in mm, the frozen
 * week as an average high in °C, river stage change in m — from FloodRisk.estimate's own inputs.
 */
export function floodReasonLine(factor: FloodFactor, fmt: Formatter): string {
  const phrase = floodReason(factor.kind);
  const value =
    factor.kind === "ALERT" ? factor.detail // quotes the event name, not the floor
      : factor.kind === "FROZEN_RUNOFF" ? (factor.value == null ? null : fmt.temperatureWithUnit(factor.value))
        : factor.kind === "RIVER_RISING" ? (factor.value == null ? null : fmt.height(factor.value))
          : factor.value == null ? null : fmt.precipitation(factor.value); // RAIN_TOTAL / RAIN_RATE / ANTECEDENT
  return value == null ? phrase : `${phrase} (${value})`;
}

/** A flood risk's why-list: one line per factor, in the model's scoring order. */
export function floodWhy(risk: FloodRisk, fmt: Formatter): string[] {
  return risk.factors.map((f) => floodReasonLine(f, fmt));
}

/** The tier headline the chips and panels share: "Closures likely (71)" style. */
export function closureHeadline(tier: "SCHOOL" | "STORES", band: ClosureBand, score: number): string {
  const words = tier === "SCHOOL" ? schoolBand(band) : storesBand(band);
  return `${words} (${score})`;
}
