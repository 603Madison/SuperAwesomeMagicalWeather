// Web push hand-off: the page writes the read token / units / watched place to IndexedDB
// (src/lib/workerstore.ts) and the service worker (public/sw.js) reads them at poke time —
// workers have no localStorage, which is why pushes used to die before /api/notify/pending.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { fakeIndexedDB } from "./fake-indexeddb.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const idb = fakeIndexedDB();
globalThis.indexedDB = idb;
const store = await import("../src/lib/workerstore.ts");

function loadWorker(factory, pending) {
  const shown = [];
  const fetched = [];
  const ctx = vm.createContext({
    self: {
      addEventListener: () => {},
      indexedDB: factory,
      registration: { showNotification: async (title, opts) => shown.push({ title, ...opts }) },
      location: { origin: "http://127.0.0.1" },
    },
    URL,
    URLSearchParams,
    fetch: async (url, init) => {
      fetched.push({ url, token: init?.headers?.["X-SAMW-Push-Token"] ?? null });
      if (url.startsWith("/api/notify/pending")) return { ok: true, status: 200, json: async () => ({ items: pending }) };
      return { ok: false, status: 404, json: async () => ({}) };
    },
    console,
  });
  vm.runInContext(readFileSync(path.join(here, "..", "public", "sw.js"), "utf8"), ctx);
  return { ctx, shown, fetched };
}

test("page and worker agree on the database names", () => {
  const sw = readFileSync(path.join(here, "..", "public", "sw.js"), "utf8");
  assert.match(sw, new RegExp(`WORKER_DB = "${store.WORKER_DB}"`));
  assert.match(sw, new RegExp(`WORKER_STORE = "${store.WORKER_STORE}"`));
  assert.match(sw, new RegExp(`TOKEN_KEY = "${store.WORKER_KEYS.token}"`));
  assert.match(sw, new RegExp(`UNITS_KEY = "${store.WORKER_KEYS.units}"`));
  assert.match(sw, new RegExp(`PLACE_KEY = "${store.WORKER_KEYS.place}"`));
});

test("workerstore put/get/delete round-trips through IndexedDB", async () => {
  assert.equal(await store.workerPut("probe", { a: 1 }), true);
  assert.deepEqual(await store.workerGet("probe"), { a: 1 });
  assert.equal(await store.workerDelete("probe"), true);
  assert.equal(await store.workerGet("probe"), null);
});

test("a token written by the page lets the worker fetch pending and show the item", async () => {
  await store.workerPut(store.WORKER_KEYS.token, "0123456789abcdef0123456789abcdef");
  await store.workerPut(store.WORKER_KEYS.place, { lat: 43.2, lon: -71.0, name: "Dover" });
  const { ctx, shown, fetched } = loadWorker(idb, [
    { id: "x1", kind: "test", title: "It works", body: "Through the server.", url: "/", time: "", threadId: "samw-test" },
  ]);
  await ctx.deliver();
  assert.deepEqual(fetched.map((f) => [f.url, f.token]), [["/api/notify/pending", "0123456789abcdef0123456789abcdef"]]);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, "It works");
  assert.equal(shown[0].tag, "samw-test");
  // A bare "/" from the queue deep-links to the watched place the page stored.
  assert.equal(shown[0].data.url, "/today?lat=43.2000&lon=-71.0000&name=Dover");
});

test("no token in IndexedDB → the worker never calls the server", async () => {
  const empty = fakeIndexedDB();
  const { ctx, shown, fetched } = loadWorker(empty, [{ id: "a", kind: "alert", title: "Warning", body: "", url: "/" }]);
  await ctx.deliver();
  assert.equal(fetched.length, 0);
  assert.equal(shown.length, 0);
});

test("the worker reads the unit choice from IndexedDB", async () => {
  const factory = fakeIndexedDB();
  factory.seed(store.WORKER_DB, store.WORKER_STORE, { "push.token": "tok", units: "us" });
  const { ctx } = loadWorker(factory, []);
  assert.equal(await ctx.idbGet("units"), "us");
  assert.equal(await ctx.idbGet("missing"), null);
});

test("without IndexedDB the worker no-ops instead of throwing", async () => {
  const { ctx, fetched } = loadWorker(undefined, []);
  await ctx.deliver();
  assert.equal(fetched.length, 0);
});
