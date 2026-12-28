// Every user-facing string on the storm-v2 surfaces (issue #26), mirrored line for line from
// core/src/commonMain/kotlin/app/northvane/core/outlook/StormV2Text.kt (commit 7ce343a) — the
// phone and the web must read the SAME wording, so web/test/storm-v2.test.mjs asserts this whole
// file against a hardcoded snapshot of the Kotlin literals; wording drift fails CI. The verdict
// sentences in the second section mirror DriveAbility.kt (verdict + windowName) for the same
// reason. Numbers arrive through the platform Formatter (lib/units.ts) and slot into templates,
// exactly as the Kotlin object's doc asks.

import type { Formatter } from "./units";
import type { ClosureBand, ClosureFactor, ClosureRisk } from "./closures";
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

/**
 * StormV2Text.closureFactor — why a closure tier scored the way it did; one short line per
 * factor. Reads the whole factor, not just its kind (2026-12-28 review): the temperature line
 * says whether the commute softened the event (a thaw) or raised it (deep cold), and black ice
 * reads "likely" only when the morning-ice estimate says LIKELY.
 */
export function closureFactor(factor: ClosureFactor): string {
  switch (factor.kind) {
    case "SNOW_BY_COMMUTE": return "snow on the roads by the morning commute";
    case "SNOW_IN_COMMUTE": return "snow falling during the commute";
    case "BLACK_ICE": return blackIceLine(factor);
    case "ICE": return "ice glazing the roads";
    case "COMMUTE_TEMP":
      return bitterCold(factor)
        ? "bitter cold keeping roads bad and buses grounded"
        : "a thawing commute softening the event";
    case "OVERNIGHT_PEAK": return "storm peaking while the plow queue builds";
    case "EARLY_END": return "storm finishing before dawn gives roads a head start";
    case "STORES_SNOW": return "deep snow blocking lots and deliveries";
    case "BACK_TO_BACK": return "back-to-back storm days: lots never fully cleared";
    case "OUTAGE": return "a likely ice-or-snow outage keeps staff and registers home";
  }
}

/** Closures adds the temperature factor at <= -18 °C (raises) or >= -1 °C (softens). */
const bitterCold = (factor: ClosureFactor): boolean => (factor.value ?? 0) <= -18;

const blackIceLine = (factor: ClosureFactor): string =>
  factor.likelihood === "likely" ? "black ice likely on untreated roads" : "black ice possible on untreated roads";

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
    // 2026-12-28 review (StormV2Text.kt): this was "", so a Hydrologic Outlook (the one product
    // that shows a LOW chip) rendered a blank verdict.
    case "LOW": return "Flooding unlikely";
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

// ---------- value-embedded reason lines ----------

/**
 * StormV2Text.describeFlood verbatim (core/.../StormV2Text.kt): one clause with the value baked
 * in, so the flood panel reads like the power-outage panel ("2.49 in of rain for the day", not
 * "…(2.49 in)"). WHY (units): rain totals/rates mm, frozen week avg high °C, river m — the
 * model's own units per kind.
 */
export function describeFlood(factor: FloodFactor, fmt: Formatter): string {
  const v = factor.value;
  switch (factor.kind) {
    case "ALERT": return factor.detail ?? "a flood product is issued for the area";
    case "RAIN_TOTAL": return `${fmt.precipitation(v)} of rain for the day`;
    case "RAIN_RATE": return `${fmt.precipitation(v)} an hour, past what drains can take`;
    case "ANTECEDENT": return `last week's ${fmt.precipitation(v)} filled the ground`;
    case "FROZEN_RUNOFF": return "frozen ground sheds the rain instead of soaking it in";
    case "RIVER_RISING": return `the river rose ${fmt.height(v)} in six hours`;
  }
}

/** StormV2Text.describeClosure verbatim. Snow values are cm on the web Formatter, mm on Kotlin's — same depth. */
export function describeClosure(factor: ClosureFactor, fmt: Formatter): string {
  const v = factor.value;
  switch (factor.kind) {
    case "SNOW_BY_COMMUTE": return `${fmt.snow(v)} on the roads by the morning commute`;
    case "SNOW_IN_COMMUTE": return `${fmt.snow(v)} falling during the commute`;
    case "BLACK_ICE": return blackIceLine(factor);
    case "ICE": return `${fmt.precipitation(v)} of ice glazing the roads`;
    case "COMMUTE_TEMP":
      return bitterCold(factor)
        ? `bitter cold on the commute (${fmt.temperatureWithUnit(v)})`
        : `a thawing commute (${fmt.temperatureWithUnit(v)})`;
    case "OVERNIGHT_PEAK": return "storm peaking while the plow queue builds";
    case "EARLY_END": return "storm finishing before dawn gives roads a head start";
    case "STORES_SNOW": return `${fmt.snow(v)} of snow in the lots`;
    case "BACK_TO_BACK": return "back-to-back storm days: lots never fully cleared";
    case "OUTAGE": return "a likely ice-or-snow outage keeps staff and registers home";
  }
}

/** StormV2Text.driveRung: short title rungs; the verdict sentence lives in the panel body. */
export function driveRung(level: DriveLevel): string {
  return ({ GOOD: "Good", WATCH: "Watch", CAUTION: "Caution", POOR: "Poor", STAY_HOME: "Stay home" } as const)[level];
}

/** StormV2Text.describeDrive verbatim (snow cm, ice/rain mm, temps °C, wind km/h). */
export function describeDrive(reason: DriveReason, fmt: Formatter): string {
  const v = reason.value;
  switch (reason.kind) {
    case "ICE_ON_ROAD": return `${fmt.precipitation(v)} of ice on the road`;
    case "SNOW_COVERED": return `${fmt.snow(v)} of snow on the roads`;
    case "SNOW_FALLING": return `snow falling, about ${fmt.snow(v)} an hour`;
    case "HEAVY_RATE": return `snow at ${fmt.snow(v)} an hour, faster than plows`;
    case "SLUSH": return `slush, ${fmt.temperatureWithUnit(v)} air`;
    case "FREEZE_AFTER_RAIN": return `wet roads freezing, ${fmt.temperatureWithUnit(v)}`;
    case "BLOWING_SNOW": return `wind blowing snow, gusts ${fmt.windSpeed(v)}`;
    case "DEEP_RECENT_SNOW": return `${fmt.snow(v)} on the ground with more coming`;
    case "WET": return "wet roads";
  }
}

/** A closure tier's why-list, in the model's scoring order. */
export function closureWhy(risk: ClosureRisk, fmt: Formatter): string[] {
  return risk.factors.map((f) => describeClosure(f, fmt));
}

/** A drive window's why-list, one line per distinct reason. */
export function driveWhy(window: DriveWindow, fmt: Formatter): string[] {
  return window.reasons.map((r) => describeDrive(r, fmt));
}

/** A flood risk's why-list, in the model's scoring order. */
export function floodWhy(risk: FloodRisk, fmt: Formatter): string[] {
  return risk.factors.map((f) => describeFlood(f, fmt));
}

/** The tier headline the chips and panels share: "Closures likely (71)" style. */
export function closureHeadline(tier: "SCHOOL" | "STORES", band: ClosureBand, score: number): string {
  const words = tier === "SCHOOL" ? schoolBand(band) : storesBand(band);
  return `${words} (${score})`;
}
