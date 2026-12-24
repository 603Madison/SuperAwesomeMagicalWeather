// Storm totals under a silent grid (Barrington NH, owner feedback on 2.10.0, 2026-12-23).
//
// The NWS gridpoint quantitativePrecipitation can be null/zeroed while the period text promises
// "rainfall amounts between 1 and 2 inches possible"; the server fills the DAILY entries from
// that prose (server/.../TextAmounts.kt) but the hourly series stays grid-sourced. lib/storm.ts
// therefore takes, per hazard, max(hourly sums, the sum of the daily entries for the dates the
// window touches) — the phone's StormV2.totals rule (shared/.../StormCard2.kt), pinned here with
// the same cases StormCard2Test.kt runs. The quiet fallback card (stormTotals) reads the same
// numbers, and the trigger thresholds are unchanged — they just test the best-estimate totals.

import test from "node:test";
import assert from "node:assert/strict";

import { stormMorningFor, stormRiskDays, stormTotals, stormWatch, worstRisk } from "../src/lib/storm.ts";

// Wall strings the ports pair with nowWallMs(null) in Node's own zone, hour-spaced from "now".
const pad = (n) => String(n).padStart(2, "0");
const wall = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const now = new Date();
const hourStart = (i) => new Date(now.getTime() + i * 3_600_000);

/** A silent-grid hour: every amount zero, light wind (the Barrington NWS series). */
const dryHour = (i) => ({
  start: wall(hourStart(i)),
  precipMm: 0, snowCm: 0, iceMm: 0,
  windSpeedKph: 12, windGustKph: 20,
});
/** The same day filled from the period prose: "rainfall amounts between 1 and 2 inches". */
const proseDay = (extra = {}) => ({
  date: wall(hourStart(1)).slice(0, 10),
  precipMm: 50.8, snowCm: 0, iceMm: 0, maxGustKph: 20,
  day: { precipMm: 20.3 }, night: { precipMm: 30.5 },
  ...extra,
});

test("silent hourly + text-backed daily: the storm card reads the daily amount", () => {
  const w = stormWatch((() => { const out = []; for (let i = 1; i <= 24; i++) out.push(dryHour(i)); return out; })(), [proseDay()], null);
  assert.equal(w.hours.length, 24);
  assert.ok(Math.abs(w.liquidMm - 50.8) < 1e-9, `liquidMm ${w.liquidMm} ≈ 50.8 (50.8 mm = the promised 2 in)`);
  assert.ok(Math.abs(w.rainMm - 50.8) < 1e-9, "the Rain numeral takes the daily amount too");
  assert.equal(w.snowCm, 0);
  assert.equal(w.iceMm, 0);
  assert.equal(w.triggered, true, "the prose-promised storm promotes the cockpit (thresholds unchanged)");
});

test("hourly totals win when the grid speaks louder than the day", () => {
  const hours = [];
  for (let i = 1; i <= 6; i++) hours.push({ ...dryHour(i), precipMm: 5 }); // 30 mm on the hourly
  const w = stormWatch(hours, [proseDay({ precipMm: 12 })], null);
  assert.ok(Math.abs(w.liquidMm - 30) < 1e-9, `30 (hourly) > 12 (daily): got ${w.liquidMm}`);
  assert.ok(Math.abs(w.rainMm - 30) < 1e-9, "rain keeps the hourly number the same way");
});

test("snow follows the same max rule, and a snow day's liquid is snow, not rain", () => {
  const hours = [];
  for (let i = 1; i <= 24; i++) hours.push(dryHour(i));
  const w = stormWatch(hours, [proseDay({ precipMm: 50, snowCm: 20 })], null);
  assert.ok(Math.abs(w.snowCm - 20) < 1e-9, "silent hourly → the daily 20 cm depth wins");
  assert.equal(w.rainMm, 0, "the fromDays split: 20 cm of snow keeps its liquid out of the rain numeral");
  assert.ok(Math.abs(w.liquidMm - 50) < 1e-9, "total liquid still follows the daily entry");
  assert.equal(w.triggered, true, "20 cm ≥ the 5 cm snow trigger");

  const snowy = [];
  for (let i = 1; i <= 6; i++) snowy.push({ ...dryHour(i), snowCm: 1.2, precipMm: 0.12 }); // 7.2 cm hourly
  const s = stormWatch(snowy, [proseDay({ snowCm: 1.2, precipMm: 1 })], null);
  assert.ok(Math.abs(s.snowCm - 7.2) < 1e-9, `7.2 (hourly) > 1.2 (daily): got ${s.snowCm}`);
});

test("the quiet totals fallback card uses the same numbers", () => {
  const hours = [];
  for (let i = 1; i <= 24; i++) hours.push(dryHour(i));
  const totals = stormTotals(hours, [proseDay()], null);
  assert.ok(totals && totals.anyPrecip, "a text-backed day is not a dry card");
  const w24 = totals.windows.find((w) => w.label === "24 h");
  assert.ok(Math.abs(w24.rainMm - 50.8) < 1e-9, `24 h rain reads the daily amount, got ${w24.rainMm}`);
  const spoke = [];
  for (let i = 1; i <= 6; i++) spoke.push({ ...dryHour(i), precipMm: 5 });
  const t2 = stormTotals(spoke, [proseDay({ precipMm: 12 })], null);
  assert.ok(Math.abs(t2.windows[0].rainMm - 30) < 1e-9, "hourly 30 > daily 12 → 30 wins here too");
});

// The 2026-12-24 chip-day rule (shared/.../StormCard2.kt StormV2.view): outage and flood grade
// the storm's worst REMAINING day, not just the next morning — Portsmouth NH lived through a
// cockpit saying "Elevated" while the same storm's today-panel said "Very high". Closures and
// drive keep the morning rule. Ported helper-by-helper; these pin the parity contract.

test("closures still speak for the next storm morning", () => {
  assert.equal(stormMorningFor(["2026-01-16", "2026-01-15"], "2026-01-15"), "2026-01-16");
  assert.equal(stormMorningFor(["2026-01-15"], "2026-01-15"), "2026-01-15"); // fully today
});

test("hazard chips grade every remaining storm day", () => {
  assert.deepEqual(stormRiskDays(["2026-01-16", "2026-01-15"], "2026-01-15"), ["2026-01-15", "2026-01-16"]);
  assert.deepEqual(stormRiskDays(["2026-01-14", "2026-01-15"], "2026-01-15"), ["2026-01-15"]);
  // A storm already fully past: the morning day, so the chips keep grading something (the
  // phone's ifEmpty fallback to the chosen day).
  assert.deepEqual(stormRiskDays(["2026-01-14"], "2026-01-15"), ["2026-01-14"]);
});

test("worstRisk ranks level first, score as tiebreak, first wins ties (Kotlin maxWithOrNull)", () => {
  const high = { level: "VERY_HIGH", score: 75 };
  const mild = { level: "ELEVATED", score: 32 };
  assert.equal(worstRisk([mild, high]), high); // the Portsmouth case: today beats tomorrow
  assert.equal(worstRisk([null, mild]), mild);
  assert.equal(worstRisk([null, undefined]), null);
  assert.equal(worstRisk([]), null);
  // Level dominates the score (40 under ELEVATED still loses to HIGH/30).
  assert.equal(worstRisk([{ level: "ELEVATED", score: 40 }, { level: "HIGH", score: 30 }]).level, "HIGH");
  const first = { level: "HIGH", score: 50 };
  assert.equal(worstRisk([first, { level: "HIGH", score: 50 }]), first);
  assert.equal(worstRisk([first, { level: "HIGH", score: 61 }]).score, 61);
});
