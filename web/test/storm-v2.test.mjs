// Storm-tracker v2 contract suite (issue #26).
//
// 1) Reads docs/models/storm-v2-vectors.json — the golden file core's StormV2VectorsTest froze —
//    rebuilds every scenario's inputs, runs the TypeScript ports (src/lib/closures.ts,
//    src/lib/drive.ts, src/lib/flood.ts, src/lib/hazards.ts), and deep-equals score / band /
//    factor-order and drive levels / windows against the committed `expect`. The vectors' hour times are absolute instants; the Kotlin
//    harness ran them in America/New_York, so each instant becomes the same zone's place-wall
//    string the /api/forecast contract carries, and the ports resolve it back via wallToEpoch.
//    WHY (units): vectors send snowCm in cm; the Kotlin multiplies to mm internally (StormV2VectorsTest
//    `Hour.toModel`) and divides by 10 again — the ports work in cm directly, same amounts.
// 2) Asserts every user-facing string in src/lib/stormtext.ts against a hardcoded snapshot of the
//    StormV2Text.kt / DriveAbility.kt literals, so wording drift fails CI.
//
// Run: npm test (node --test test/) — pure ESM + Node's built-in TypeScript stripping.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { schoolRisk, storesRisk } from "../src/lib/closures.ts";
import { DRIVE_LABELS, DRIVE_ORDER, driveForDay, driveReport } from "../src/lib/drive.ts";
import { estimateFloodRisk } from "../src/lib/flood.ts";
import { estimateOutage } from "../src/lib/hazards.ts";
import { Formatter } from "../src/lib/units.ts";
import { describeClosure, describeDrive, describeFlood, driveRung } from "../src/lib/stormtext.ts";
import {
  CLOSURE_SCHOOL_TITLE, CLOSURE_STORES_TITLE, STORM_TRIGGER_TITLE, closureFactor, driveReason,
  driveVerdict, driveVerdictAround, driveWindow, driveWindowPhrase, floodLevel, floodReason,
  gustRun, schoolBand, stormWindow, storesBand,
} from "../src/lib/stormtext.ts";
import { wallOfInstant } from "../src/lib/time.ts";

const ZONE = "America/New_York"; // StormV2VectorsTest's zone — the vectors were frozen against it
const here = path.dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(readFileSync(path.join(here, "..", "..", "docs", "models", "storm-v2-vectors.json"), "utf8"));

test("vectors file is the modelVersion the ports claim", () => {
  assert.equal(vectors.modelVersion, "8");
  assert.equal(vectors.closures.length, 14, "scenario set changed: regenerate and re-check the port");
  assert.equal(vectors.flood.length, 12, "flood scenario set changed: regenerate and re-check the port");
  assert.equal(vectors.outage.length, 11, "outage scenario set changed: regenerate and re-check the port");
});

/** Mirror of StormV2VectorsTest.Hour.toModel, in contract units (cm in, cm read). */
function toInputHour(h) {
  return {
    start: wallOfInstant(new Date(h.t), ZONE),
    temperatureC: h.tempC ?? null,
    snowCm: h.snowCm ?? null,
    iceMm: h.iceMm ?? null,
    precipMm: (h.rainMm ?? 0) + (h.snowCm ?? 0) / 10, // harness: rain + snow water equivalent
    windSpeedKph: h.windKph ?? null,
    windGustKph: h.gustKph ?? null,
  };
}

for (const scenario of vectors.closures) {
  test(`golden vector: ${scenario.name}`, () => {
    const input = scenario.input;
    const expect = scenario.expect;
    const day = { date: input.dayDate, pop: input.pop ?? null };
    const hours = input.hours.map(toInputHour);
    const morning = input.blackIce == null ? null : { blackIce: input.blackIce.toLowerCase() };
    const adjacent = (input.adjacentSnowCm ?? []).map((cm) => ({ snowCm: cm, iceMm: null }));
    const outage = input.outage == null ? null : { level: input.outage, factors: (input.outageKinds ?? []).map((k) => ({ kind: k.toLowerCase() })) };

    const school = schoolRisk(day, hours, morning, ZONE);
    assert.equal(school.score, expect.school.score, "school score");
    assert.equal(school.band, expect.school.band, "school band");
    assert.deepEqual(school.factors.map((f) => f.kind), expect.school.factors, "school factors in order");

    const stores = storesRisk(day, hours, adjacent, outage, morning, ZONE);
    assert.equal(stores.score, expect.stores.score, "stores score");
    assert.equal(stores.band, expect.stores.band, "stores band");
    assert.deepEqual(stores.factors.map((f) => f.kind), expect.stores.factors, "stores factors in order");

    const report = driveReport(day.date, hours, ZONE);
    assert.deepEqual(report.hours.map((h) => DRIVE_ORDER.indexOf(h.level)), expect.drive.levels, "drive levels per hour");
    assert.deepEqual(
      report.windows.map((w) => ({ name: w.name, level: DRIVE_ORDER.indexOf(w.level) })),
      expect.drive.windows,
      "drive windows (name + level, in the Kotlin's morning→evening→tonight order)",
    );

    // What the apps draw for the day (DriveAbility.forDay): the day's own hours, the ledger
    // seeded from 18:00 the evening before. An empty expect means the Kotlin returned null.
    assert.ok(expect.driveDay, "every closure case carries driveDay");
    const day2 = driveForDay(day.date, hours, ZONE);
    assert.deepEqual((day2?.hours ?? []).map((h) => DRIVE_ORDER.indexOf(h.level)), expect.driveDay.levels, "driveDay levels per hour");
    assert.deepEqual(
      (day2?.windows ?? []).map((w) => ({ name: w.name, level: DRIVE_ORDER.indexOf(w.level) })),
      expect.driveDay.windows,
      "driveDay windows",
    );
  });
}

// ---------- flood vectors (FloodRisk.kt, docs/models "flood") ----------

/** The vectors carry abstract inputs (dayTotalMm, weekMm, …); rebuild the contract slices. */
const FLOOD_DAY = "2026-01-15"; // midwinter EST: the alert instants below are plain -05:00
const shiftDay = (date, days) => {
  const d = new Date(`${date}T12:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
function floodInputs(input) {
  const day = { date: FLOOD_DAY, precipMm: input.dayTotalMm, snowCm: 0 };
  // One hour inside the app's 06:00→06:00 window carries the worst-hour total; the model only
  // reads the day's max, so the surrounding dry hours would change nothing (kept minimal on purpose).
  const hours = [{ start: `${FLOOD_DAY}T12:00`, precipMm: input.worstHourMm }];
  const history = input.weekMm.length === 0
    ? null
    : { days: input.weekMm.map((mm, i) => ({ date: shiftDay(FLOOD_DAY, -(i + 1)), precipMm: mm, maxTC: input.coldWeek ? -2 : 6 })) };
  const alerts = input.alertEvents.map((event) => ({
    event,
    onset: `${FLOOD_DAY}T09:00:00-05:00`, // overlaps [06:00, next 06:00)
    effective: null, sent: null, ends: null,
    expires: `${FLOOD_DAY}T21:00:00-05:00`,
  }));
  return { day, hours, history, alerts, river: input.riverChange6hM };
}

for (const scenario of vectors.flood) {
  test(`golden vector (flood): ${scenario.name}`, () => {
    const { day, hours, history, alerts, river } = floodInputs(scenario.input);
    const expect = scenario.expect;
    const risk = estimateFloodRisk(day, hours, history, alerts, ZONE, river);
    assert.equal(risk.level, expect.level, "flood level");
    assert.equal(risk.score, expect.score, "flood score");
    assert.equal(risk.alertEvent, expect.alertEvent, "flood alertEvent");
    assert.deepEqual(risk.factors.map((f) => f.kind), expect.factors, "flood factors in scoring order");
  });
}

// ---------- outage vectors (OutageEstimator.kt, docs/models "outage") ----------

/**
 * StormV2VectorsTest.computeOutage's DailyForecast, as a contract DayPeriod: the harness's
 * high/low (2 / −4 °C), gust and sustained maxima in km/h, rain and ice in mm — and snow in the
 * contract's cm (the Kotlin carries mm; hazards.ts multiplies back to mm for its ramps, same
 * physical amount). thunderChance → thunderProb; alertEvents → plain onset/ends alerts, the
 * same two the Kotlin harness builds (2026-12-25: the bare wind-and-rain cap keys off them).
 */
function outageDay(input) {
  return {
    date: input.dayDate,
    highC: 2.0,
    lowC: -4.0,
    pop: 60,
    precipMm: input.rainMm > 0 ? input.rainMm : null,
    snowCm: input.snowMm > 0 ? input.snowMm / 10 : null,
    iceMm: input.iceMm > 0 ? input.iceMm : null,
    maxGustKph: input.gustKph ?? null,
    windMaxKph: input.windKph ?? null,
    thunderProb: input.thunder > 0 ? input.thunder : null,
    day: null,
    night: null,
  };
}

for (const scenario of vectors.outage) {
  test(`golden vector (outage): ${scenario.name}`, () => {
    const expect = scenario.expect;
    const alerts = (scenario.input.alertEvents ?? []).map((event) => ({
      id: `o-${event}`, event,
      onset: `${scenario.input.dayDate}T12:00:00Z`, ends: `${scenario.input.dayDate}T23:00:00Z`,
    }));
    const risk = estimateOutage(outageDay(scenario.input), alerts, ZONE);
    assert.equal(risk.level, expect.level, "outage level");
    assert.equal(risk.score, expect.score, "outage score");
    assert.deepEqual(risk.factors.map((f) => f.kind.toUpperCase()), expect.factors, "outage factors in scoring order");
  });
}

// ---------- wording snapshot: the StormV2Text.kt / DriveAbility.kt literals, copied verbatim ----------

const KOTLIN_SCHOOL_BAND = {
  NONE: "Open",
  POSSIBLE: "Delays possible",
  LIKELY: "Likely delay or early release",
  SHUT: "Closures likely",
};
const KOTLIN_STORES_BAND = {
  NONE: "Open as usual",
  POSSIBLE: "Some reduced hours",
  LIKELY: "Reduced hours likely, some closed",
  SHUT: "Many closed",
};
// closureFactor reads the whole factor (2026-12-28): BLACK_ICE and COMMUTE_TEMP vary with it.
const KOTLIN_CLOSURE_FACTOR = {
  SNOW_BY_COMMUTE: "snow on the roads by the morning commute",
  SNOW_IN_COMMUTE: "snow falling during the commute",
  ICE: "ice glazing the roads",
  OVERNIGHT_PEAK: "storm peaking while the plow queue builds",
  EARLY_END: "storm finishing before dawn gives roads a head start",
  STORES_SNOW: "deep snow blocking lots and deliveries",
  BACK_TO_BACK: "back-to-back storm days: lots never fully cleared",
  OUTAGE: "a likely ice-or-snow outage keeps staff and registers home",
};
const KOTLIN_DRIVE_WINDOW = { MORNING: "Morning drive", EVENING: "Evening drive", TONIGHT: "Tonight" };
const KOTLIN_DRIVE_VERDICT = {
  GOOD: "Roads looking fine",
  WATCH: "Slippery stretches: leave more distance",
  CAUTION: "Plowable but slow: allow extra time",
  POOR: "Poor roads: avoid driving if you can",
  STAY_HOME: "Stay home if you can",
};
const KOTLIN_DRIVE_REASON = {
  ICE_ON_ROAD: "ice glazing the road",
  SNOW_COVERED: "snow-covered roads",
  SNOW_FALLING: "snow falling faster than plows clear",
  HEAVY_RATE: "snow falling too fast to drive",
  SLUSH: "slush from snow into near-freezing air",
  FREEZE_AFTER_RAIN: "wet roads freezing as temperatures drop",
  BLOWING_SNOW: "wind blowing snow across the roads",
  DEEP_RECENT_SNOW: "deep snow with more coming",
  WET: "wet roads",
};
// DriveAbility.kt: the enum labels and the verdict sentences around the lowercase window names.
const KOTLIN_DRIVE_LABELS = {
  GOOD: "Good to drive",
  WATCH: "Drive with attention",
  CAUTION: "Poor roads: allow time",
  POOR: "Bad: avoid if you can",
  STAY_HOME: "Stay home",
};
const KOTLIN_WINDOW_PHRASE = {
  MORNING: "the morning commute",
  EVENING: "the evening commute",
  TONIGHT: "tonight",
};
const KOTLIN_VERDICT_AROUND = {
  "WATCH|MORNING": "Slippery stretches around the morning commute: leave more distance",
  "CAUTION|EVENING": "Plowable but slow around the evening commute: allow extra time",
  "POOR|TONIGHT": "Poor roads tonight: avoid driving if you can",
  "STAY_HOME|MORNING": "Stay home if you can through the morning commute",
};
// StormV2Text.kt flood strings (the third risk chip, added beside the #26 cockpit work).
const KOTLIN_FLOOD_LEVEL = {
  LOW: "Flooding unlikely",
  ELEVATED: "Flooding possible",
  HIGH: "Flooding likely where water collects",
  VERY_HIGH: "Flooding expected: stay clear of low water",
};
const KOTLIN_FLOOD_REASON = {
  ALERT: "a flood product is issued for the area",
  RAIN_TOTAL: "a heavy rain total for the day",
  RAIN_RATE: "rain falling faster than drains can take",
  ANTECEDENT: "the ground already full from last week's rain",
  FROZEN_RUNOFF: "frozen ground shedding rain instead of soaking it in",
  RIVER_RISING: "the nearby river climbing fast",
};

test("StormV2Text bands, factors, titles, windows, verdicts, reasons — verbatim", () => {
  for (const band of Object.keys(KOTLIN_SCHOOL_BAND)) assert.equal(schoolBand(band), KOTLIN_SCHOOL_BAND[band], `schoolBand ${band}`);
  for (const band of Object.keys(KOTLIN_STORES_BAND)) assert.equal(storesBand(band), KOTLIN_STORES_BAND[band], `storesBand ${band}`);
  for (const kind of Object.keys(KOTLIN_CLOSURE_FACTOR)) assert.equal(closureFactor({ kind, value: null }), KOTLIN_CLOSURE_FACTOR[kind], `closureFactor ${kind}`);
  assert.equal(closureFactor({ kind: "BLACK_ICE", value: null, likelihood: "likely" }), "black ice likely on untreated roads");
  assert.equal(closureFactor({ kind: "BLACK_ICE", value: null, likelihood: "possible" }), "black ice possible on untreated roads");
  assert.equal(closureFactor({ kind: "COMMUTE_TEMP", value: -20 }), "bitter cold keeping roads bad and buses grounded");
  assert.equal(closureFactor({ kind: "COMMUTE_TEMP", value: -18 }), "bitter cold keeping roads bad and buses grounded");
  assert.equal(closureFactor({ kind: "COMMUTE_TEMP", value: 1.5 }), "a thawing commute softening the event");
  for (const name of Object.keys(KOTLIN_DRIVE_WINDOW)) assert.equal(driveWindow(name), KOTLIN_DRIVE_WINDOW[name], `driveWindow ${name}`);
  for (const level of Object.keys(KOTLIN_DRIVE_VERDICT)) assert.equal(driveVerdict(level), KOTLIN_DRIVE_VERDICT[level], `driveVerdict ${level}`);
  for (const kind of Object.keys(KOTLIN_DRIVE_REASON)) assert.equal(driveReason(kind), KOTLIN_DRIVE_REASON[kind], `driveReason ${kind}`);
  for (const level of Object.keys(KOTLIN_FLOOD_LEVEL)) assert.equal(floodLevel(level), KOTLIN_FLOOD_LEVEL[level], `floodLevel ${level}`);
  for (const kind of Object.keys(KOTLIN_FLOOD_REASON)) assert.equal(floodReason(kind), KOTLIN_FLOOD_REASON[kind], `floodReason ${kind}`);
  assert.equal(CLOSURE_SCHOOL_TITLE, "School & work");
  assert.equal(CLOSURE_STORES_TITLE, "Stores & deliveries");
  assert.equal(STORM_TRIGGER_TITLE, "Storm coming");
});

test("DriveAbility labels, window phrases and verdict sentences — verbatim", () => {
  for (const level of Object.keys(KOTLIN_DRIVE_LABELS)) assert.equal(DRIVE_LABELS[level], KOTLIN_DRIVE_LABELS[level], `DriveLevel label ${level}`);
  for (const name of Object.keys(KOTLIN_WINDOW_PHRASE)) assert.equal(driveWindowPhrase(name), KOTLIN_WINDOW_PHRASE[name], `windowName ${name}`);
  for (const [key, want] of Object.entries(KOTLIN_VERDICT_AROUND)) {
    const [level, name] = key.split("|");
    assert.equal(driveVerdictAround(level, name), want, `verdict ${key}`);
  }
  assert.equal(driveVerdictAround("GOOD", "MORNING"), null, "GOOD says nothing, like the Kotlin's null verdict");
});

test("gustRun and stormWindow templates — verbatim (en dash, then arrow)", () => {
  assert.equal(gustRun("40 mph", 9, "7 PM", "2 AM"), "Gusts over 40 mph: 9 h, 7 PM\u20132 AM");
  assert.equal(stormWindow("Tonight 6 PM", "Tomorrow 7 AM"), "Storm window: Tonight 6 PM \u2192 Tomorrow 7 AM");
});

// The value-embedded panel lines added for the uniform risk-card design (owner request
// 2026-12-23): snapshots of StormV2Text.describeFlood/describeClosure/describeDrive/driveRung.
const us = new Formatter("us");
test("StormV2Text.describe* sentences — verbatim, values formatted per unit system", () => {
  assert.equal(describeFlood({ kind: "RAIN_TOTAL", value: 50.8 }, us), "2.00 in of rain for the day");
  assert.equal(describeFlood({ kind: "RAIN_RATE", value: 12.7 }, us), "0.50 in an hour, past what drains can take");
  assert.equal(describeFlood({ kind: "ANTECEDENT", value: 133 }, us), "last week's 5.24 in filled the ground");
  assert.equal(describeFlood({ kind: "FROZEN_RUNOFF", value: -3 }, us), "frozen ground sheds the rain instead of soaking it in");
  assert.equal(describeFlood({ kind: "RIVER_RISING", value: 0.9 }, us), "the river rose 3.0 ft in six hours");
  assert.equal(describeFlood({ kind: "ALERT", value: 85, detail: "Flood Warning" }, us), "Flood Warning");
  assert.equal(describeClosure({ kind: "SNOW_BY_COMMUTE", value: 15 }, us), "5.9 in on the roads by the morning commute");
  assert.equal(describeClosure({ kind: "BLACK_ICE", likelihood: "likely" }, us), "black ice likely on untreated roads");
  assert.equal(describeClosure({ kind: "BLACK_ICE", likelihood: "possible" }, us), "black ice possible on untreated roads");
  assert.equal(describeClosure({ kind: "COMMUTE_TEMP", value: -20 }, us), "bitter cold on the commute (-4 °F)");
  assert.equal(describeClosure({ kind: "COMMUTE_TEMP", value: 2 }, us), "a thawing commute (36 °F)");
  assert.equal(describeClosure({ kind: "OUTAGE" }, us), "a likely ice-or-snow outage keeps staff and registers home");
  assert.equal(describeDrive({ kind: "SNOW_COVERED", value: 8 }, us), "3.1 in of snow on the roads");
  assert.equal(describeDrive({ kind: "HEAVY_RATE", value: 6 }, us), "snow at 2.4 in an hour, faster than plows");
  assert.equal(describeDrive({ kind: "BLOWING_SNOW", value: 65 }, us), "wind blowing snow, gusts 40 mph");
  assert.equal(describeDrive({ kind: "WET", value: 2 }, us), "wet roads");
  assert.deepEqual(Object.values({
    GOOD: driveRung("GOOD"), WATCH: driveRung("WATCH"), CAUTION: driveRung("CAUTION"),
    POOR: driveRung("POOR"), STAY_HOME: driveRung("STAY_HOME"),
  }), ["Good", "Watch", "Caution", "Poor", "Stay home"]);
});
