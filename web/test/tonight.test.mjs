// Tonight digest suite (Feature 3). Three layers, all runnable under npm test:
// 1) Template parity: the sentence engine in src/lib/tonight.ts and the inline copy in public/sw.js
//    (loaded into a node:vm sandbox the way a worker scope exposes top-level functions) must render
//    identical strings for identical facts — and both must match a hardcoded snapshot of the
//    Tonight.kt templates (verbatim literals).
// 2) Facts parity: app-side tonightFacts (full lib modules) vs the worker's compact tonightFacts
//    over the same fixture slices — the shared rule set (storm window, frost, pipe rung, glaze /
//    rain-then-freeze ice, aurora gating) must agree case for case.
// 3) The earn-its-keep rule end to end: a mocked 'tonight' poke through deliver() shows NO
//    notification when nothing is notable, and the exact snapshot text when a storm is coming.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { tonightFacts as appFacts, tonightSentences as appSentences } from "../src/lib/tonight.ts";
import { wallToEpoch } from "../src/lib/time.ts";
import { fakeIndexedDB } from "./fake-indexeddb.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ZONE = "America/New_York";
const NOW = wallToEpoch("2026-12-21T21:30", ZONE); // a Monday-evening poke at Athens, GA

// ---------- the worker, loaded as a script scope (function declarations become context globals) ----------
// The worker reads its token and units from IndexedDB (it has no localStorage): each worker gets
// a fresh fake database seeded the way the page leaves it after subscribing.
function loadWorker(pokes, { idb = seededIdb() } = {}) {
  const src = readFileSync(path.join(here, "..", "public", "sw.js"), "utf8");
  const shown = [];
  const fetched = [];
  const ctx = vm.createContext({
    self: {
      addEventListener: () => {},
      indexedDB: idb,
      registration: { showNotification: async (title, opts) => shown.push({ title, ...opts }) },
      clients: { matchAll: async () => [], openWindow: async () => {} },
      location: { origin: "http://127.0.0.1" },
      skipWaiting: () => {},
    },
    URL,
    URLSearchParams,
    fetch: async (url, init) => {
      fetched.push({ url, token: init?.headers?.["X-SAMW-Push-Token"] ?? null });
      const body = pokes[url.split("?")[0]] ?? null;
      return body == null
        ? { ok: false, status: 404, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => body };
    },
    console,
  });
  vm.runInContext(src, ctx);
  return { ctx, shown, fetched };
}

function seededIdb(entries = { "push.token": "tok", units: "metric" }) {
  const idb = fakeIndexedDB();
  idb.seed("samw-web-worker", "kv", entries);
  return idb;
}

// vm-context arrays/objects come from a different realm: node:assert's strict deepEqual rejects
// them on prototype grounds. JSON-clone before comparing (the values are pure JSON anyway).
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------- fixtures ----------
// Built against the REAL current time: the worker composes with Date.now(), so a frozen
// calendar would make the end-to-end poke tests fail whenever they run after that date.
const hour = (ms) => new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone: ZONE }).format(new Date(ms));
const fmt = { temperature: (c) => `${Math.round(c)}°` }; // == sw temp(c, us=false)

const NOW_MS = Date.now();
const nyWall = (date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour") === "24" ? "00" : g("hour")}`;
};
const addDay = (date, days) => {
  const d = new Date(`${date}T12:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const TODAY = nyWall(new Date(NOW_MS)).slice(0, 10);
const TOMORROW = addDay(TODAY, 1);
const DAY2 = addDay(TODAY, 2);
// 44 hourly place-wall labels: today 00:00 → tomorrow 19:00 (every window these fixtures need).
const labels = Array.from({ length: 44 }, (_, i) =>
  new Date(Date.parse(`${TODAY}T00:00Z`) + i * 3_600_000).toISOString().slice(0, 13));
// The storm starts one hour ahead and runs 8 h: totals stay "Snowstorm" (80 mm < 150) at any
// run time, and it always begins before tomorrow 9 AM.
const STORM_START = nyWall(new Date(NOW_MS + 3_600_000));
const wetUntil = new Date(Date.parse(`${STORM_START}:00Z`) + 7 * 3_600_000).toISOString().slice(0, 13);

function hours(spec) {
  // spec: [{h, tempC, precipMm?, snowCm?, iceMm?, skyCover?}] with h = "YYYY-MM-DDTHH"
  return spec.map((s) => ({
    start: `${s.h}:00`, isDay: Number(s.h.slice(11, 13)) >= 7 && Number(s.h.slice(11, 13)) < 17,
    text: null, icon: null, condition: null, temperatureC: s.tempC, feelsLikeC: null,
    precipProb: s.precipProb ?? null, precipMm: s.precipMm ?? 0, snowCm: s.snowCm ?? 0, iceMm: s.iceMm ?? 0,
    windSpeedKph: s.windKph ?? 10, windGustKph: s.gustKph ?? 18, windDirection: 320,
    humidity: 0.8, dewpointC: null, skyCover: s.skyCover ?? 0.5, thunderProb: null,
  }));
}
function day(date, extra) {
  return {
    date, sunrise: `${date}T07:31`, sunset: `${date}T16:58`, highC: 2, lowC: -2, pop: 0,
    precipMm: 0, snowCm: 0, iceMm: 0, maxGustKph: 20, thunderProb: 0,
    humidityRange: [0.6, 0.9], cloudRange: [0.3, 0.8],
    day: null, night: null, ...extra,
  };
}

const quietFc = {
  timeZone: ZONE,
  hourly: hours(labels.map((h) => ({ h, tempC: 4.5, precipMm: 0 }))),
  daily: [day(TODAY), day(TOMORROW), day(DAY2)],
};

const stormFc = {
  timeZone: ZONE,
  hourly: hours(labels.map((h) => {
    const heavy = h >= STORM_START && h <= wetUntil;
    return { h, tempC: -4, snowCm: heavy ? 1 : 0, precipMm: heavy ? 0.1 : 0, skyCover: 0.9 };
  })),
  daily: [
    day(TODAY, { highC: 0, lowC: -4, pop: 90, precipMm: 4, snowCm: 4 }),
    day(TOMORROW, { highC: -3, lowC: -9, pop: 90, precipMm: 6, snowCm: 6 }),
    day(DAY2),
  ],
};

// frost + pipes + glaze morning + aurora, one fixture exercising every shared rule at once.
const icyFc = {
  timeZone: ZONE,
  hourly: hours(labels.map((h) => ({
    h,
    tempC: h < `${TOMORROW}T06` ? -0.5 : -13.5, // frosty, deep-cold for the pipe rung
    iceMm: h >= `${TOMORROW}T05` && h <= `${TOMORROW}T07` ? 0.3 : 0, // glaze before the commute
    precipMm: h >= `${TOMORROW}T05` && h <= `${TOMORROW}T07` ? 0.3 : 0,
    skyCover: 0.2,
  }))),
  daily: [
    day(TODAY, { highC: -8, lowC: -14 }),
    day(TOMORROW, { highC: -10, lowC: -15 }),
    day(DAY2),
  ],
};
// Flat G5 blocks (Kp 9.7: Athens GA needs the oval well south) across the dark window: whichever block the night reaches, the peak is the same.
const auroraBands = Array.from({ length: 8 }, (_, i) => ({
  timeTag: `${i < 4 ? TODAY : TOMORROW}T${String(i < 4 ? 12 + i * 3 : (i - 4) * 3).padStart(2, "0")}:00Z`,
  kp: 9.7,
  kind: "forecast",
}));

// ---------- 1) templates: app engine == worker engine == Tonight.kt snapshot ----------

const sampleFacts = {
  storm: { title: "Soaking rain", startMs: wallToEpoch("2026-12-21T20:00", ZONE) },
  frostLowC: -2.4,
  pipeLevel: "HIGH",
  blackIce: "likely",
  aurora: { peakAtMs: wallToEpoch("2026-12-21T22:00", ZONE), view: "CAMERA" },
};
// Tonight.kt templates (storm/frost/pipe/ice/aurora lines, slot values substituted).
const KOTLIN_TONIGHT_SNAPSHOT = [
  `Soaking rain starts around ${hour(sampleFacts.storm.startMs)}.`,
  `Frost tonight, low ${fmt.temperature(sampleFacts.frostLowC)}.`,
  "Frozen pipe risk is high: drip faucets and open sink cabinets.",
  "Black ice likely by morning.",
  `Northern lights possible around ${hour(sampleFacts.aurora.peakAtMs)} (phone camera only).`,
];

test("tonightSentences — app engine, worker copy and the Kotlin snapshot agree", () => {
  const { ctx } = loadWorker({});
  assert.deepEqual(appSentences(sampleFacts, fmt, hour), KOTLIN_TONIGHT_SNAPSHOT);
  assert.deepEqual(plain(ctx.tonightSentences(sampleFacts, false, hour)), KOTLIN_TONIGHT_SNAPSHOT);
  // Tonight.kt's garden branch stays app-side (the worker has no garden setting).
  const gardenFacts = { ...sampleFacts, storm: null, pipeLevel: null, blackIce: null, aurora: null };
  assert.deepEqual(
    appSentences(gardenFacts, fmt, hour, { garden: true }),
    [`Frost tonight (low ${fmt.temperature(sampleFacts.frostLowC)}): cover tender plants.`],
  );
});

test("empty facts → no sentences (the no-notification rule)", () => {
  const { ctx } = loadWorker({});
  const empty = { storm: null, frostLowC: null, pipeLevel: null, blackIce: null, aurora: null };
  assert.deepEqual(appSentences(empty, fmt, hour), []);
  assert.deepEqual(plain(ctx.tonightSentences(empty, false, hour)), []);
});

// ---------- 2) facts parity: full engine vs the worker's compact port ----------

test("tonightFacts parity — quiet night (nothing notable)", () => {
  const { ctx } = loadWorker({});
  const app = appFacts(quietFc, [], [], null, null, null, NOW_MS);
  const sw = ctx.tonightFacts(quietFc, [], 33.953, -83.378, NOW_MS, ZONE);
  assert.deepEqual(app, { storm: null, frostLowC: null, pipeLevel: null, blackIce: null, aurora: null });
  assert.deepEqual(plain(sw), plain(app));
});

test("tonightFacts parity — storm tonight", () => {
  const { ctx } = loadWorker({});
  const app = appFacts(stormFc, [], [], null, null, null, NOW_MS);
  const sw = ctx.tonightFacts(stormFc, [], 33.953, -83.378, NOW_MS, ZONE);
  assert.ok(app.storm, "the engine sees the snowstorm");
  assert.equal(app.storm.title, "Snowstorm");
  assert.deepEqual(plain(sw), plain(app));
});

test("tonightFacts parity — frost, pipes, glaze ice and an aurora night", () => {
  const { ctx } = loadWorker({});
  const app = appFacts(icyFc, [], auroraBands, null, 33.953, -83.378, NOW_MS);
  const sw = ctx.tonightFacts(icyFc, auroraBands, 33.953, -83.378, NOW_MS, ZONE);
  assert.equal(app.frostLowC, -13.5);
  assert.equal(app.pipeLevel, "HIGH");
  assert.equal(app.blackIce, "likely");
  // The night is live until tomorrow's dawn; after that both engines must stay silent on aurora.
  const dawnMs = wallToEpoch(`${TOMORROW}T07:01`, ZONE);
  if (NOW_MS < dawnMs) assert.ok(app.aurora, "G3+ over Georgia lights up tonight");
  else assert.equal(app.aurora, null);
  assert.equal(sw.frostLowC, app.frostLowC);
  assert.equal(sw.pipeLevel, app.pipeLevel);
  assert.equal(sw.blackIce, app.blackIce);
  assert.deepEqual(plain(sw.aurora), plain(app.aurora));
  assert.equal(sw.storm, app.storm);
});

// ---------- 3) deliver(): the poke earns its keep ----------

test("tonight poke with nothing notable shows NO notification", async () => {
  const { ctx, shown } = loadWorker({
    "/api/notify/pending": { items: [{ kind: "tonight", title: "Tonight", body: "", url: "/today?lat=43.6610&lon=-70.2550&name=Portland", threadId: "tn-1" }] },
    "/api/forecast": quietFc,
    "/api/aurora": { bands: [] },
  });
  await ctx.deliver();
  assert.deepEqual(shown, [], "a boring tonight must stay silent");
});

test("tonight poke with a storm shows the snapshot text", async () => {
  const { ctx, shown } = loadWorker({
    "/api/notify/pending": { items: [{ kind: "tonight", title: "Tonight", body: "", url: "/today?lat=33.9530&lon=-83.3780&name=Athens", threadId: "tn-2" }] },
    "/api/forecast": stormFc,
    "/api/aurora": { bands: [] },
  });
  await ctx.deliver();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, "Tonight in Athens");
  // Snapshot template (Tonight.kt): "<title> starts around <hour>." — frost joins in after 8 PM-ish.
  assert.match(shown[0].body, /^Snowstorm starts around \d{1,2} (AM|PM)\./);
  assert.equal(shown[0].tag, "tn-2");
});
