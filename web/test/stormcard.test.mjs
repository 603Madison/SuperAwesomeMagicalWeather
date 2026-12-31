// Storm card v3 fixes: unit labels on the stat tiles, the recap snapshot merge, the recap
// sentence, and the place-zone expiry.
import test from "node:test";
import assert from "node:assert/strict";

import { Formatter } from "../src/lib/units.ts";
import { amountTile, gustTile, hoursTile, rateLabel, rateTile } from "../src/lib/stormstats.ts";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const recap = await import("../src/lib/stormrecap.ts");

const us = new Formatter("us");
const metric = new Formatter("metric");

// ---------- stat tiles ----------

test("gust tile speaks the user's wind unit", () => {
  assert.deepEqual(gustTile(us, 80.47), { value: "50", unit: "mph" });
  assert.deepEqual(gustTile(metric, 80.47), { value: "80", unit: "km/h" });
  assert.deepEqual(gustTile(us, null), { value: "—", unit: null });
});

test("heaviest-hour tile: one unit mark, never ″in/h, and metric reads mm/h", () => {
  assert.deepEqual(rateTile(us, 7.62), { value: "0.30", unit: "in/h" });
  assert.deepEqual(rateTile(metric, 7.62), { value: "7.6", unit: "mm/h" });
  assert.deepEqual(rateTile(us, 0.2), { value: "—", unit: null }); // under the 0.5 mm floor
  assert.equal(rateLabel(us, 7.62), "0.30 in/h");
  assert.equal(rateLabel(metric, 7.62), "7.6 mm/h");
  assert.doesNotMatch(rateLabel(us, 7.62), /″/);
});

test("amount and hours tiles split the formatter's own unit", () => {
  assert.deepEqual(amountTile(us.precipitation(25.4)), { value: "1.00", unit: "in" });
  assert.deepEqual(amountTile(metric.snow(12)), { value: "12.0", unit: "cm" });
  assert.deepEqual(amountTile("—"), { value: "—", unit: null });
  assert.deepEqual(hoursTile(14), { value: "14", unit: "h" });
});

// ---------- recap merge ----------

const hour = (start, rainMm, gustKph = 30) => ({ start, rainMm, snowCm: 0, iceMm: 0, gustKph });
const snapAt = (fromWall, toWall, hours, rainMm, gustKph = 70) =>
  ({ title: "Storm coming", fromWall, toWall, rainMm, snowCm: 0, iceMm: 0, gustKph, hours });

test("merge keeps the hours already saved and the earliest start as the strip moves on", () => {
  const first = { ...snapAt("2026-12-27T08:00", "2026-12-27T14:00",
    [hour("2026-12-27T08:00", 3), hour("2026-12-27T09:00", 7), hour("2026-12-27T10:00", 10), hour("2026-12-27T11:00", 9)], 40), place: "p", savedMs: 0 };
  // Two hours later the live strip starts at 10:00 and the remaining-total is smaller.
  const later = snapAt("2026-12-27T10:00", "2026-12-27T15:00",
    [hour("2026-12-27T10:00", 12), hour("2026-12-27T11:00", 8), hour("2026-12-27T12:00", 4)], 30, 75);
  const merged = recap.mergeStormSnapshot(first, later);
  assert.equal(merged.fromWall, "2026-12-27T08:00");
  assert.equal(merged.toWall, "2026-12-27T15:00");
  assert.deepEqual(merged.hours.map((h) => [h.start.slice(11), h.rainMm]),
    [["08:00", 3], ["09:00", 7], ["10:00", 12], ["11:00", 8], ["12:00", 4]]);
  assert.equal(merged.rainMm, 40); // the whole-storm call survives the shrinking remainder
  assert.equal(merged.gustKph, 75);
});

test("merge replaces a stored storm that ended before this one began", () => {
  const old = { ...snapAt("2026-12-25T08:00", "2026-12-25T12:00", [hour("2026-12-25T08:00", 5)], 20), place: "p", savedMs: 0 };
  const next = snapAt("2026-12-27T08:00", "2026-12-27T12:00", [hour("2026-12-27T08:00", 2)], 10);
  assert.deepEqual(recap.mergeStormSnapshot(old, next), next);
  assert.deepEqual(recap.mergeStormSnapshot(null, next), next);
});

test("recordStormSnapshot merges into storage instead of overwriting", () => {
  store.clear();
  recap.recordStormSnapshot("p", snapAt("2026-12-27T08:00", "2026-12-27T12:00",
    [hour("2026-12-27T08:00", 3), hour("2026-12-27T09:00", 7)], 20), 1);
  recap.recordStormSnapshot("p", snapAt("2026-12-27T09:00", "2026-12-27T12:00",
    [hour("2026-12-27T09:00", 6), hour("2026-12-27T10:00", 5)], 15), 2);
  const back = recap.loadStormSnapshotRaw("p");
  assert.deepEqual(back.hours.map((h) => h.start.slice(11)), ["08:00", "09:00", "10:00"]);
  assert.equal(back.fromWall, "2026-12-27T08:00");
  assert.equal(back.savedMs, 2);
});

// ---------- recap sentence ----------

const base = { actualRainMm: 0, forecastRainMm: 0, actualSnowCm: 0, forecastSnowCm: 0, actualGustKph: null, forecastGustKph: null };

test("recap sentence compares each total with its own call, in the user's units", () => {
  const s = recap.recapSentence({ ...base, actualRainMm: 30.48, forecastRainMm: 50.8, actualGustKph: 96.56, forecastGustKph: 80.47 }, us);
  assert.equal(s, "Rain came in under the call: 1.20 in against 2.00 in; and gusts peaked at 60 mph, above the 50 mph forecast.");
  const m = recap.recapSentence({ ...base, actualRainMm: 30, forecastRainMm: 28, actualGustKph: 60, forecastGustKph: 90 }, metric);
  assert.equal(m, "Rain landed about where it was called: 30.0 mm against 28.0 mm; and gusts topped out at 60 km/h, short of the 90 km/h forecast.");
  assert.doesNotMatch(m, /mph|40\+/);
});

test("a snow-only storm says nothing about a rain call it never had", () => {
  const s = recap.recapSentence({ ...base, actualSnowCm: 30, forecastSnowCm: 20 }, us);
  assert.equal(s, "Snow beat the forecast: 11.8 in against 7.9 in called.");
  assert.doesNotMatch(s, /rain/i);
});

test("nothing to compare → no sentence", () => {
  assert.equal(recap.recapSentence(base, us), null);
  assert.equal(recap.recapSentence({ ...base, actualGustKph: 50 }, us), null); // no gust call
});

// ---------- place-zone expiry ----------

test("recap expiry converts the stored wall end in the place's zone", () => {
  const snap = { ...snapAt("2026-12-27T08:00", "2026-12-28T06:00", [hour("2026-12-27T08:00", 3)], 10), place: "p", savedMs: 0 };
  // 06:00 in Honolulu (UTC−10) is 16:00Z; +36 h → 2026-12-30T04:00Z.
  assert.equal(recap.recapExpired(snap, Date.parse("2026-12-30T03:59:00Z"), "Pacific/Honolulu"), false);
  assert.equal(recap.recapExpired(snap, Date.parse("2026-12-30T04:01:00Z"), "Pacific/Honolulu"), true);
  // Same instant read in Tokyo (UTC+9): 06:00 JST = 21:00Z on the 27th; +36 h → 29T09:00Z.
  assert.equal(recap.recapExpired(snap, Date.parse("2026-12-29T09:01:00Z"), "Asia/Tokyo"), true);
});
