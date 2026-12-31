import type { HourPeriod, PastHour } from "./types";
import type { Formatter } from "./units";
import { wallToEpoch } from "./time";

/**
 * Storm-card persistence (owner 2026-12-28: "make the storm tracker persist for a day or so
 * after the storm, and show historical information").
 *
 * While a storm cockpit is live we snapshot the essentials to localStorage under a per-place
 * key. Once the trigger lapses, StormCard2 reads the snapshot back: if the storm wrapped within
 * STORM_RECAP_HOURS it renders a recap (what actually fell, from the /api/forecast `past`
 * series) instead of disappearing. Older than that, or a different place, it's cleared — "a day
 * or so." Pure functions here; the component owns when to call them.
 */

export interface StormSnapshotHour {
  /** Place-wall start, e.g. "2026-12-27T14:00" (the contract's wall convention). */
  start: string;
  rainMm: number;
  snowCm: number;
  iceMm: number;
  gustKph: number | null;
}

export interface StormSnapshot {
  /** The stored key's place signature; a snapshot from another lat/lon never loads. */
  place: string;
  title: string;
  /** Window as the cockpit knew it; toWall is the exclusive end, same as the strip's line. */
  fromWall: string | null;
  toWall: string | null;
  rainMm: number;
  snowCm: number;
  iceMm: number;
  gustKph: number | null;
  hours: StormSnapshotHour[];
  /** Epoch ms of the last write; used only for a "captured …" footnote. */
  savedMs: number;
}

const KEY = (place: string) => `samw-web.storm.last:${place}`;

/** How long a passed storm stays on screen as a recap. "a day or so" (owner). */
export const STORM_RECAP_HOURS = 36;

/** Cap the stored series so a wide mobile-width storm can't grow the key unbounded. */
const CAP_HOURS = 48;

export function saveStormSnapshot(place: string, snap: Omit<StormSnapshot, "place" | "savedMs">, nowMs: number): void {
  try {
    const body: StormSnapshot = { ...snap, place, savedMs: nowMs, hours: snap.hours.slice(-CAP_HOURS) };
    localStorage.setItem(KEY(place), JSON.stringify(body));
  } catch {
    // Private mode / quota — persistence is a bonus, never fatal.
  }
}

/**
 * Fold the cockpit's latest view into what is already stored. The live strip only ever holds
 * the hours still ahead (stormSpan moves its start forward as the storm plays out), so writing
 * it over the snapshot each hour shrank the recap to the storm's tail. Merging keeps the hours
 * already saved before the new strip's first hour and the earliest start; the newer forecast
 * replaces the hours it covers and decides the end. Totals keep the largest call (the remaining
 * total shrinks as hours pass, so the first full-storm figure is the whole-storm forecast).
 * A stored storm that ended before this one began is a different storm: replaced, not merged.
 */
export function mergeStormSnapshot(
  prev: StormSnapshot | null,
  next: Omit<StormSnapshot, "place" | "savedMs">,
): Omit<StormSnapshot, "place" | "savedMs"> {
  if (!prev || !Array.isArray(prev.hours)) return next;
  const prevEnd = prev.toWall ?? prev.hours[prev.hours.length - 1]?.start ?? null;
  const nextStart = next.fromWall ?? next.hours[0]?.start ?? null;
  if (prevEnd != null && nextStart != null && prevEnd < nextStart) return next; // a new storm
  const firstNew = next.hours[0]?.start ?? next.fromWall ?? null;
  const kept = firstNew == null ? prev.hours : prev.hours.filter((h) => h.start < firstNew);
  const earliest = [prev.fromWall, next.fromWall].filter((w): w is string => w != null).sort()[0] ?? null;
  const maxOf = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b));
  return {
    title: next.title,
    fromWall: earliest,
    toWall: next.toWall ?? prev.toWall,
    rainMm: Math.max(prev.rainMm ?? 0, next.rainMm),
    snowCm: Math.max(prev.snowCm ?? 0, next.snowCm),
    iceMm: Math.max(prev.iceMm ?? 0, next.iceMm),
    gustKph: maxOf(prev.gustKph, next.gustKph),
    hours: [...kept, ...next.hours].slice(-CAP_HOURS),
  };
}

/** The component's write: merge into the stored snapshot (mergeStormSnapshot), then save. */
export function recordStormSnapshot(place: string, next: Omit<StormSnapshot, "place" | "savedMs">, nowMs: number): void {
  const prev = loadStormSnapshotRaw(place);
  saveStormSnapshot(place, mergeStormSnapshot(prev && prev.place === place ? prev : null, next), nowMs);
}

/** The stored snapshot without the expiry gate (so callers can clear expired keys). */
export function loadStormSnapshotRaw(place: string): StormSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY(place));
    return raw ? (JSON.parse(raw) as StormSnapshot) : null;
  } catch {
    return null;
  }
}

export function loadStormSnapshot(place: string, nowMs: number, zone?: string | null): StormSnapshot | null {
  const snap = loadStormSnapshotRaw(place);
  if (!snap || snap.place !== place || !Array.isArray(snap.hours) || snap.rainMm == null) return null;
  if (recapExpired(snap, nowMs, zone)) return null;
  return snap;
}

export function clearStormSnapshot(place: string): void {
  try {
    localStorage.removeItem(KEY(place));
  } catch {
    /* nothing to clean up */
  }
}

/**
 * True once the storm's end + the recap window have both slipped past [nowMs] (true epoch ms).
 * The stored walls are the place's clock, so they're converted in the place's [zone]; without
 * one, the browser's zone is the best guess.
 */
export function recapExpired(snap: StormSnapshot, nowMs: number, zone?: string | null): boolean {
  const endWall = snap.toWall ?? snap.hours[snap.hours.length - 1]?.start;
  if (!endWall) return true;
  const end = wallToEpoch(endWall, zone ?? null);
  if (!Number.isFinite(end)) return true;
  return end + STORM_RECAP_HOURS * 3_600_000 < nowMs;
}

/** Build the live snapshot from a just-evaluated cockpit: the hours that made the strip. */
export function snapshotFrom(
  title: string,
  fromWall: string | null,
  toWall: string | null,
  totals: { rainMm: number; snowCm: number; iceMm: number; gustKph: number | null },
  strip: HourPeriod[],
): Omit<StormSnapshot, "place" | "savedMs"> {
  const liquid: StormSnapshotHour[] = strip.map((h) => ({
    start: h.start,
    rainMm: (h.precipMm ?? 0) - (h.iceMm ?? 0),
    snowCm: h.snowCm ?? 0,
    iceMm: h.iceMm ?? 0,
    gustKph: h.windGustKph ?? null,
  }));
  return {
    title,
    fromWall,
    toWall,
    rainMm: totals.rainMm,
    snowCm: totals.snowCm,
    iceMm: totals.iceMm,
    gustKph: totals.gustKph,
    hours: liquid,
  };
}

/** One hour of the recap chart: forecast vs what the `past` analysis says actually fell. */
export interface RecapHour {
  start: string;
  forecastRainMm: number;
  forecastSnowCm: number;
  forecastGustKph: number | null;
  actualRainMm: number;
  actualSnowCm: number;
  actualGustKph: number | null;
}

export interface StormRecap {
  fromWall: string | null;
  toWall: string | null;
  actualRainMm: number;
  actualSnowCm: number;
  actualIceMm: number;
  actualGustKph: number | null;
  gustiestAt: string | null;
  hours: RecapHour[];
  /** False when the past series stopped before the storm's end (short coverage → label it). */
  complete: boolean;
  forecastRainMm: number;
  forecastSnowCm: number;
  forecastGustKph: number | null;
  savedMs: number;
}

/**
 * Pair the stored forecast strip with the observed `past` series inside the storm window.
 * `past` (from /api/forecast?past=N) leads for what actually fell; the snapshot fills the
 * forecast side. Missing a past row just means that hour is unmeasured, not zero.
 */
export function buildRecap(snap: StormSnapshot, past: PastHour[], nowMs: number, zone?: string | null): StormRecap | null {
  if (recapExpired(snap, nowMs, zone)) return null;
  const from = snap.fromWall ?? snap.hours[0]?.start ?? null;
  const to = snap.toWall ?? snap.hours[snap.hours.length - 1]?.start ?? null;
  if (from == null || to == null) return null;
  const pastByStart = new Map(past.map((h) => [h.start.slice(0, 13), h]));
  const hours: RecapHour[] = [];
  let actualRain = 0;
  let actualSnow = 0;
  let actualIce = 0;
  let actualGust: number | null = null;
  let gustiestAt: string | null = null;
  let measured = 0;
  for (const h of snap.hours) {
    const key = h.start.slice(0, 13);
    const obs = pastByStart.get(key);
    if (obs) {
      measured += 1;
      const ar = obs.rainMm ?? 0;
      const as = obs.snowCm ?? 0;
      const ai = obs.condition === "freezing_rain" ? 0.3 : 0;
      actualRain += ar;
      actualSnow += as;
      actualIce += ai;
      if (obs.windGustKph != null && (actualGust == null || obs.windGustKph > actualGust)) {
        actualGust = obs.windGustKph;
        gustiestAt = obs.start;
      }
      hours.push({
        start: h.start, forecastRainMm: h.rainMm, forecastSnowCm: h.snowCm, forecastGustKph: h.gustKph,
        actualRainMm: ar, actualSnowCm: as, actualGustKph: obs.windGustKph ?? null,
      });
    } else {
      hours.push({
        start: h.start, forecastRainMm: h.rainMm, forecastSnowCm: h.snowCm, forecastGustKph: h.gustKph,
        actualRainMm: NaN, actualSnowCm: NaN, actualGustKph: null,
      });
    }
  }
  if (measured === 0) return null; // nothing behind now to recap against
  return {
    fromWall: from,
    toWall: to,
    actualRainMm: actualRain,
    actualSnowCm: actualSnow,
    actualIceMm: actualIce,
    actualGustKph: actualGust,
    gustiestAt,
    hours,
    complete: measured >= snap.hours.length * 0.7,
    forecastRainMm: snap.rainMm,
    forecastSnowCm: snap.snowCm ?? 0,
    forecastGustKph: snap.gustKph,
    savedMs: snap.savedMs,
  };
}

/** How an actual figure compares with its call: within ±[band] reads as "about as called". */
function versus(actual: number, forecast: number, band = 0.2): "over" | "under" | "near" {
  const ratio = actual / forecast;
  return ratio >= 1 + band ? "over" : ratio <= 1 - band ? "under" : "near";
}

/**
 * The recap's one-line verdict, each clause true to its own numbers and in the user's units:
 * rain and snow are compared only when the forecast called for some (a snow-only storm has
 * no rain call to have "landed where it was called"), gusts only when both peaks are known.
 * Nothing to compare → null, and the card prints no sentence.
 */
export function recapSentence(
  recap: Pick<StormRecap, "actualRainMm" | "forecastRainMm" | "actualSnowCm" | "forecastSnowCm" | "actualGustKph" | "forecastGustKph">,
  f: Formatter,
): string | null {
  const clauses: string[] = [];
  const amount = (what: string, actual: number, forecast: number, fmt: (v: number) => string) => {
    const a = fmt(actual);
    const c = fmt(forecast);
    switch (versus(actual, forecast)) {
      case "over": return `${what} beat the forecast: ${a} against ${c} called`;
      case "under": return `${what} came in under the call: ${a} against ${c}`;
      default: return `${what} landed about where it was called: ${a} against ${c}`;
    }
  };
  if (recap.forecastRainMm >= 0.5) clauses.push(amount("rain", recap.actualRainMm, recap.forecastRainMm, (v) => f.precipitation(v)));
  if (recap.forecastSnowCm >= 0.5) clauses.push(amount("snow", recap.actualSnowCm, recap.forecastSnowCm, (v) => f.snow(v)));
  if (recap.actualGustKph != null && recap.forecastGustKph != null && recap.forecastGustKph > 0) {
    const a = f.windSpeed(recap.actualGustKph);
    const c = f.windSpeed(recap.forecastGustKph);
    switch (versus(recap.actualGustKph, recap.forecastGustKph, 0.1)) { // gust peaks: a tighter ±10 %
      case "over": clauses.push(`gusts peaked at ${a}, above the ${c} forecast`); break;
      case "under": clauses.push(`gusts topped out at ${a}, short of the ${c} forecast`); break;
      default: clauses.push(`gusts peaked at ${a}, close to the ${c} forecast`);
    }
  }
  if (clauses.length === 0) return null;
  const text = clauses.length === 1 ? clauses[0] : `${clauses.slice(0, -1).join("; ")}; and ${clauses[clauses.length - 1]}`;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
