// Storm totals under a silent grid (Barrington NH, owner feedback on 2.10.0, 2026-12-23).
//
// The NWS gridpoint quantitativePrecipitation can be null/zeroed while the period text promises
// "rainfall amounts between 1 and 2 inches possible"; the server fills the DAILY entries from
// that prose (server/.../TextAmounts.kt) but the hourly series stays grid-sourced. lib/storm.ts
// therefore takes, per hazard, the hourly sum when the grid says anything (> 0) and the sum of the
// daily entries for the dates the window touches only when it is silent — the phone's
// StormV2.totals rule (shared/.../StormCard2.kt, 2026-12-28: no longer max()), pinned here with
// the same cases StormCard2Test.kt runs. The quiet fallback card (stormTotals) reads the same
// numbers, and the trigger thresholds test these same totals.

import test from "node:test";
import assert from "node:assert/strict";

import { storm2Day, stormMorningFor, stormRiskDays, stormTotals, stormWatch, worstRisk } from "../src/lib/storm.ts";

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
  // ...and over a fatter daily entry too (2026-12-28 review: max() made the estimate an upper
  // bound — whole 06:00–06:00 days, prose ranges at their top end).
  const fat = stormWatch(hours, [proseDay({ precipMm: 50.8 })], null);
  assert.ok(Math.abs(fat.liquidMm - 30) < 1e-9, `hourly 30 stands over a daily 50.8: got ${fat.liquidMm}`);
  assert.ok(Math.abs(fat.rainMm - 30) < 1e-9, "rain the same");
});

test("snow follows the same pick rule, and a snow day's liquid is snow, not rain", () => {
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
  const t3 = stormTotals(spoke, [proseDay({ precipMm: 50.8 })], null);
  assert.ok(Math.abs(t3.windows[0].rainMm - 30) < 1e-9, "hourly 30 stands over a daily 50.8 here too");
});

// storm2Day (2026-12-28 review, StormV2.mornings / view): the drive strip's snow ledger starts
// at 18:00 the evening before, and the river gauge's 6 h change speaks for today only.
const ZONE = "America/New_York";
const hourAt = (start, extra = {}) => ({
  start, isDay: false, text: null, icon: null, condition: null, temperatureC: -8, feelsLikeC: null,
  precipProb: 90, precipMm: 0, snowCm: 0, iceMm: 0, windSpeedKph: 10, windGustKph: 15,
  windDirection: null, humidity: null, dewpointC: null, skyCover: null, thunderProb: null, ...extra,
});
const dayOf = (date, extra = {}) => ({
  date, sunrise: null, sunset: null, highC: -4, lowC: -10, pop: 90, precipMm: 0, snowCm: 0, iceMm: 0,
  maxGustKph: 15, thunderProb: null, humidityRange: null, cloudRange: null, day: null, night: null, ...extra,
});

test("storm2Day: an evening dump is still on the morning's roads", () => {
  const hours = [
    ...[18, 19, 20, 21, 22].map((h) => hourAt(`2026-12-08T${h}:00`, { snowCm: 4, precipMm: 0.4 })),
    hourAt("2026-12-09T01:00"), hourAt("2026-12-09T07:00"), hourAt("2026-12-09T08:00"),
  ];
  const days = [dayOf("2026-12-08", { snowCm: 20 }), dayOf("2026-12-09")];
  const b = storm2Day(days[1], days, hours, [], null, ZONE, null, Date.parse("2026-12-08T17:00:00Z"));
  const morning = b.drive.find((w) => w.name === "MORNING");
  assert.ok(morning, "the morning window exists");
  assert.notEqual(morning.level, "GOOD", "20 cm from last evening is not 'Roads looking fine'");
  assert.equal(morning.reasons[0].kind, "SNOW_COVERED");
});

test("storm2Day: the river's 6 h change raises today's flood risk only", () => {
  const rivers = { gages: [{ distanceKm: 3, stageChange6hM: 0.9 }] };
  const days = [dayOf("2026-12-09"), dayOf("2026-12-10")];
  const nowMs = Date.parse("2026-12-09T15:00:00Z"); // 10 AM in New York on the 9th
  const today = storm2Day(days[0], days, [], [], null, ZONE, rivers, nowMs);
  const tomorrow = storm2Day(days[1], days, [], [], null, ZONE, rivers, nowMs);
  assert.deepEqual(today.flood.factors.map((f) => f.kind), ["RIVER_RISING"]);
  assert.deepEqual(tomorrow.flood.factors, [], "a NOW reading says nothing about tomorrow");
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

// ---------- stormrecap: persist-after-storm + historical recap (owner 2026-12-28) ----------

// Node has no localStorage; stormrecap guards its calls in try/catch, so tests install a stub.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const recap = await import("../src/lib/stormrecap.ts");

test("saveStormSnapshot/loadStormSnapshot round-trip per place, expiry clears", () => {
  const place = "43.18,-71.29";
  const snapBody = recap.snapshotFrom("Storm coming", "2026-12-27T08:00", "2026-12-28T06:00",
    { rainMm: 71, snowCm: 0, iceMm: 0, gustKph: 83 },
    [{ start: "2026-12-27T14:00", precipMm: 11, snowCm: 0, iceMm: 0, windGustKph: 60 }], 1_766_000_000_000);
  // nowMs well inside 36 h after the 06:00 end on the 28th: 28T12:00Z ≈ 1766088000000.
  const inside = Date.parse("2026-12-28T12:00:00Z");
  recap.saveStormSnapshot(place, snapBody, inside);
  const back = recap.loadStormSnapshot(place, inside);
  assert.ok(back, "fresh snapshot loads");
  assert.equal(back.toWall, "2026-12-28T06:00");
  assert.equal(recap.loadStormSnapshot("99.9,99.9", inside), null); // other place never sees it
  assert.equal(recap.loadStormSnapshot(place, Date.parse("2026-12-30T00:00:00Z")), null); // "a day or so" expired
});

test("buildRecap pairs stored forecast hours with the observed past series", () => {
  const snap = {
    place: "p", title: "Storm coming", fromWall: "2026-12-27T08:00", toWall: "2026-12-28T06:00",
    rainMm: 71, snowCm: 0, iceMm: 0, gustKph: 83, savedMs: Date.parse("2026-12-28T11:00:00Z"),
    hours: [
      { start: "2026-12-27T08:00", rainMm: 3, snowCm: 0, iceMm: 0, gustKph: 28 },
      { start: "2026-12-27T09:00", rainMm: 7, snowCm: 0, iceMm: 0, gustKph: 34 },
      { start: "2026-12-27T10:00", rainMm: 10, snowCm: 0, iceMm: 0, gustKph: 44 },
      { start: "2026-12-27T11:00", rainMm: 9, snowCm: 0, iceMm: 0, gustKph: 48 },
    ],
  };
  const past = [
    { start: "2026-12-27T08:00", rainMm: 2.4, snowCm: 0, windGustKph: 26, condition: "rain" },
    { start: "2026-12-27T09:00", rainMm: 7.8, snowCm: 0, windGustKph: 37, condition: "rain" },
    { start: "2026-12-27T10:00", rainMm: 11.2, snowCm: 0, windGustKph: 58, condition: "rain" },
    // 11:00 unmeasured, and an out-of-window row nobody asked for:
    { start: "2026-12-27T06:00", rainMm: 40, snowCm: 0, windGustKph: 90, condition: "rain" },
  ];
  const nowMs = Date.parse("2026-12-28T12:00:00Z");
  const r = recap.buildRecap(snap, past, nowMs);
  assert.ok(r);
  assert.equal(r.actualRainMm, 21.4); // ONLY the window's hours — 06:00 never joins
  assert.equal(r.actualGustKph, 58);
  assert.equal(r.gustiestAt, "2026-12-27T10:00");
  assert.equal(r.hours.filter((h) => !Number.isNaN(h.actualRainMm)).length, 3);
  assert.equal(r.complete, true); // 3 of 4 measured ≥ the 70 % coverage bar
  assert.equal(r.forecastRainMm, 71);
});

test("buildRecap returns null with nothing measured or when expired", () => {
  const snap = {
    place: "p", title: "t", fromWall: "2026-12-26T08:00", toWall: "2026-12-27T06:00",
    rainMm: 40, snowCm: 0, iceMm: 0, gustKph: 60, savedMs: 0,
    hours: [{ start: "2026-12-26T14:00", rainMm: 5, snowCm: 0, iceMm: 0, gustKph: 40 }],
  };
  assert.equal(recap.buildRecap(snap, [], Date.parse("2026-12-27T00:00:00Z")), null); // no past rows
  assert.equal(recap.buildRecap(snap, [{ start: "2026-12-26T14:00", rainMm: 4, snowCm: 0, windGustKph: 41, condition: "rain" }], Date.parse("2026-12-29T00:00:00Z")), null); // expired
});
