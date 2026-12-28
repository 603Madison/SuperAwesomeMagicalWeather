import type { HourPeriod, PastHour } from "./types";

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

export function loadStormSnapshot(place: string, nowMs: number): StormSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY(place));
    if (!raw) return null;
    const snap = JSON.parse(raw) as StormSnapshot;
    if (!snap || snap.place !== place || !Array.isArray(snap.hours) || snap.rainMm == null) return null;
    if (recapExpired(snap, nowMs)) return null;
    return snap;
  } catch {
    return null;
  }
}

export function clearStormSnapshot(place: string): void {
  try {
    localStorage.removeItem(KEY(place));
  } catch {
    /* nothing to clean up */
  }
}

/** True once the storm's end + the recap window have both slipped past [nowMs]. */
export function recapExpired(snap: StormSnapshot, nowMs: number): boolean {
  const endWall = snap.toWall ?? snap.hours[snap.hours.length - 1]?.start;
  if (!endWall) return true;
  return wallPlusHoursMs(endWall, STORM_RECAP_HOURS) < nowMs;
}

/** The recap's projected storm-end time as epoch ms; wall arithmetic via the Date's own zone
 * (the app's convention for display-side wall math, same as lib/storm.ts wallMs). */
export function wallPlusHoursMs(wall: string, hours: number): number {
  const t = Date.parse(`${wall}:00`);
  if (!Number.isFinite(t)) return 0;
  return t + hours * 3_600_000;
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
  forecastGustKph: number | null;
  savedMs: number;
}

/**
 * Pair the stored forecast strip with the observed `past` series inside the storm window.
 * `past` (from /api/forecast?past=N) leads for what actually fell; the snapshot fills the
 * forecast side. Missing a past row just means that hour is unmeasured, not zero.
 */
export function buildRecap(snap: StormSnapshot, past: PastHour[], nowMs: number): StormRecap | null {
  if (recapExpired(snap, nowMs)) return null;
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
    forecastGustKph: snap.gustKph,
    savedMs: snap.savedMs,
  };
}
