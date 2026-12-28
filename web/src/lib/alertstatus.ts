// What the alert surfaces may honestly say about the latest /api/alerts check. An empty list
// only means "no alerts" when the check itself succeeded: a failed request (api.weather.gov
// answering 502 in the middle of a storm) must never read as "No active alerts".

export type AlertSource = "nws" | "iem";

export const ALERTS_FAILED_TEXT =
  "Couldn't check alerts right now — the National Weather Service isn't answering. Check weather.gov or local radio/TV.";

export const ALERTS_IEM_NOTE =
  "weather.gov's alert service isn't answering, so these come from the Iowa Environmental Mesonet's copy of the NWS alerts (warnings, watches and advisories, without full text).";

export type AlertStatus =
  /** The latest check answered; `alerts` is the truth (empty = none in effect). */
  | { kind: "ok"; source: AlertSource }
  /** The latest check failed and nothing for this place is on hand: say so, never "none". */
  | { kind: "failed"; lastOkAt: number | null }
  /** The latest check failed; the alerts shown are the last ones loaded for this place. */
  | { kind: "stale"; lastOkAt: number | null; source: AlertSource };

/**
 * `failed`: the alerts slice is in the store's failedSlices. `alerts`: what the store kept — the
 * store only keeps a previous answer for the SAME place, so a non-empty list here is this place's.
 */
export function alertStatus(input: {
  failed: boolean;
  alerts: readonly unknown[];
  lastOkAt: number | null;
  source: AlertSource | null | undefined;
}): AlertStatus {
  const source: AlertSource = input.source === "iem" ? "iem" : "nws";
  if (!input.failed) return { kind: "ok", source };
  if (input.alerts.length > 0) return { kind: "stale", lastOkAt: input.lastOkAt, source };
  return { kind: "failed", lastOkAt: input.lastOkAt };
}
