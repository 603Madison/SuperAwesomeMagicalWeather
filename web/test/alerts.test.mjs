// The alert surfaces' honesty rule: a failed /api/alerts check never reads as "No active alerts".
import test from "node:test";
import assert from "node:assert/strict";

import { alertStatus, ALERTS_FAILED_TEXT, ALERTS_IEM_NOTE } from "../src/lib/alertstatus.ts";

test("a failed check with nothing kept is 'failed', not 'ok'", () => {
  const s = alertStatus({ failed: true, alerts: [], lastOkAt: null, source: undefined });
  assert.deepEqual(s, { kind: "failed", lastOkAt: null });
  assert.match(ALERTS_FAILED_TEXT, /Couldn't check alerts right now/);
});

test("a failed check keeps this place's previous alerts as 'stale' with their check time", () => {
  const s = alertStatus({ failed: true, alerts: [{ id: "a" }, { id: "b" }], lastOkAt: 1_766_900_000_000, source: "nws" });
  assert.deepEqual(s, { kind: "stale", lastOkAt: 1_766_900_000_000, source: "nws" });
});

test("a successful check is 'ok' (empty = none); the source defaults to nws and carries iem", () => {
  assert.deepEqual(alertStatus({ failed: false, alerts: [], lastOkAt: 1, source: null }), { kind: "ok", source: "nws" });
  assert.deepEqual(alertStatus({ failed: false, alerts: [{}], lastOkAt: 1, source: "iem" }), { kind: "ok", source: "iem" });
  assert.match(ALERTS_IEM_NOTE, /Iowa Environmental Mesonet/);
});
