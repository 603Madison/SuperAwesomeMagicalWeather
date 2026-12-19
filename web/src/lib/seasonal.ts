// Ports of the two pure seasonal estimators:
// - core/.../outlook/FoliageEstimator.kt — modelled fall color (no free feed exists, the Kotlin
//   says so); latitude-driven typical peak, this year's shift from observed September nights,
//   gust/rain leaf drop on the forecast. Elevation is unknown to the web server, so it rides at
//   sea level (the Kotlin's own default when history lacks it).
// - core/.../outlook/YardOutlooks.kt SapAdvisor — sap flows on a thaw after a freezing night.
// Both hide off-season exactly like the mobile OutlookScreen (foliage: report() returns null;
// sap: inSeason() is false).

import type { DayPeriod, HistoryResponse, HourPeriod } from "./types";
import { cToF, kphToMph } from "./units";
import { addDays, todayDateInZone, wallMs } from "./time";

/** MudEstimator.ramp: piecewise-linear through the given points. */
function ramp(x: number, points: [number, number][]): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

// --- Foliage ---

export type FoliageStageId = "green" | "turning" | "moderate" | "near_peak" | "peak" | "past_peak" | "bare";

export const FOLIAGE_LABELS: Record<FoliageStageId, string> = {
  green: "Mostly green",
  turning: "Starting to turn",
  moderate: "Moderate color",
  near_peak: "Near peak",
  peak: "Peak color",
  past_peak: "Past peak",
  bare: "Leaves down",
};

export type FoliageNoteId = "cool_nights" | "warm_fall" | "hard_freeze" | "dry" | "high_elevation" | "no_history";

/** OutlookText.foliageNote, verbatim. */
export const FOLIAGE_NOTES: Record<FoliageNoteId, string> = {
  cool_nights: "Cool nights this fall are bringing color early",
  warm_fall: "A warm fall is delaying color",
  hard_freeze: "A hard freeze hurried leaves along",
  dry: "Dry weather may mute colors and drop leaves early",
  high_elevation: "Higher elevations color and drop earlier than the valleys",
  no_history: "Based on typical timing only (recent temperatures unavailable)",
};

export interface FoliageReport {
  estimatedPeak: string;
  shiftDays: number;
  todayStage: FoliageStageId;
  todayColorPercent: number;
  leafDropDays: string[];
  notes: FoliageNoteId[];
}

/** FoliageEstimator.typicalPeak (elevation unknown on the web → 0 m). */
export function typicalPeak(year: number, latitude: number): string {
  const shift = Math.round(Math.max(-30, Math.min(35, -5.0 * (latitude - 43.0))));
  return addDays(`${year}-10-18`, shift);
}

export function foliageReport(
  latitude: number,
  history: HistoryResponse | null,
  daily: DayPeriod[],
  timeZone: string | null | undefined,
): FoliageReport | null {
  if (latitude < 32.0 || latitude > 55.0) return null; // FoliageEstimator.applies
  const today = todayDateInZone(timeZone);
  const year = Number(today.slice(0, 4));
  const typical = typicalPeak(year, latitude);
  // Shown from ~5 weeks before typical peak until leaves are down (FoliageEstimator.report gate).
  if (today < addDays(typical, -40) || today > addDays(typical, 35)) return null;

  const notes: FoliageNoteId[] = [];
  let shift = 0;
  const fall = (history?.days ?? []).filter((d) => d.date >= `${year}-09-01` && d.date < today && d.minTC != null);
  if (fall.length >= 7) {
    const anomaly = avg(fall.map((d) => cToF(d.minTC as number) - expectedLowF(d.date, latitude)));
    shift += Math.max(-7, Math.min(7, anomaly * 1.2)); // warmer nights → later
    if (anomaly <= -2) notes.push("cool_nights");
    if (anomaly >= 2) notes.push("warm_fall");
    const hardFreezes = fall.filter((d) => cToF(d.minTC as number) <= 28.0 && d.date < typical).length;
    if (hardFreezes > 0) {
      shift -= Math.min(6.0, 2.0 * hardFreezes);
      notes.push("hard_freeze");
    }
    const rainIn = fall.reduce((s, d) => s + (d.precipMm ?? 0), 0) / 25.4;
    if (fall.length >= 21 && rainIn < fall.length * 0.12 * 0.5) {
      shift -= 3.0;
      notes.push("dry");
    }
  } else {
    notes.push("no_history");
  }

  const peak = addDays(typical, Math.round(shift));
  let dropBoost = 0;
  const leafDropDays: string[] = [];
  let todayStage: FoliageStageId = "green";
  let todayColorPercent = 0;
  for (const day of daily.filter((d) => d.date >= today)) {
    const delta = daysBetween(peak, day.date) + dropBoost;
    const stage = stageFor(delta);
    const gustMph = day.maxGustKph != null ? kphToMph(day.maxGustKph) : 0;
    const rainIn = (day.precipMm ?? 0) / 25.4;
    const drop = delta >= -5 && stage !== "bare" && (gustMph >= 35 || rainIn >= 1.0);
    if (drop) {
      dropBoost += 3;
      leafDropDays.push(day.date);
    }
    if (day.date === today) {
      todayStage = stage;
      todayColorPercent = Math.round(colorPercent(delta));
    }
  }
  return { estimatedPeak: peak, shiftDays: Math.round(shift), todayStage, todayColorPercent, leafDropDays, notes };
}

function avg(list: number[]): number {
  return list.reduce((a, b) => a + b, 0) / list.length;
}

/** FoliageEstimator.expectedLowF: rough normal fall low by latitude (no elevation on the web). */
function expectedLowF(date: string, latitude: number): number {
  const daysSinceSep1 = daysBetween(`${date.slice(0, 4)}-09-01`, date);
  return 55.0 - 0.33 * daysSinceSep1 - 1.5 * (latitude - 43.0);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00`) - Date.parse(`${from}T12:00`)) / 86_400_000);
}

/** FoliageEstimator.stageFor. */
function stageFor(daysFromPeak: number): FoliageStageId {
  if (daysFromPeak < -28) return "green";
  if (daysFromPeak < -18) return "turning";
  if (daysFromPeak < -9) return "moderate";
  if (daysFromPeak < -3) return "near_peak";
  if (daysFromPeak <= 4) return "peak";
  if (daysFromPeak <= 18) return "past_peak";
  return "bare";
}

/** FoliageEstimator.colorPercent. */
function colorPercent(daysFromPeak: number): number {
  return ramp(daysFromPeak, [[-35, 0], [-28, 5], [-18, 20], [-9, 50], [-3, 80], [0, 95], [4, 90], [13, 50], [18, 25], [25, 10]]);
}

// --- Maple sap ---

export type SapRating = "none" | "light" | "good" | "great";

export interface SapDay {
  date: string;
  rating: SapRating;
  score: number;
  nightLowC: number | null;
  highC: number | null;
}

export type SapNoteId = "warm_nights" | "deep_freeze";

/** SapAdvisor.inSeason: mid-January to end of April, in sugar-maple latitudes. */
export function sapInSeason(today: string, latitude: number): boolean {
  const month = Number(today.slice(5, 7));
  const day = Number(today.slice(8, 10));
  if (latitude < 35 || latitude > 60) return false;
  if (month === 1) return day >= 15;
  return month === 2 || month === 3 || month === 4;
}

/** SapAdvisor.rate. */
function sapRate(nightLowC: number | null, highC: number | null, skyCoverPercent: number | null): [SapRating, number] {
  if (nightLowC == null || highC == null || highC <= 1.0) return ["none", 0];
  if (nightLowC > -1.0) {
    // A night that barely froze gives a short, light run at best.
    return nightLowC <= 1.0 && highC >= 2.0 && highC <= 12.0 ? ["light", 25] : ["none", 0];
  }
  const freeze = ramp(nightLowC, [[-20, 30], [-14, 60], [-10, 90], [-6, 100], [-3, 85], [-1, 45]]);
  const thaw = ramp(highC, [[1, 0], [3, 60], [5, 100], [8, 100], [11, 70], [15, 30], [18, 10]]);
  const sun = (skyCoverPercent ?? 100) <= 40 ? 10 : 0;
  const score = Math.min(100, Math.round(Math.min(freeze, thaw) + sun));
  const rating: SapRating = score >= 75 ? "great" : score >= 50 ? "good" : score >= 20 ? "light" : "none";
  return [rating, score];
}

/** SapAdvisor.report over the web's daily/hourly/history pieces. */
export function sapReport(
  daily: DayPeriod[],
  hourly: HourPeriod[],
  history: HistoryResponse | null,
  timeZone: string | null | undefined,
): { days: SapDay[]; note: SapNoteId | null } | null {
  const today = todayDateInZone(timeZone);
  const upcoming = daily.filter((d) => d.date >= today);
  if (upcoming.length === 0) return null;
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const historyByDate = new Map((history?.days ?? []).map((d) => [d.date, d]));
  const days: SapDay[] = upcoming.map((d) => {
    const high = d.highC;
    const low = nightBefore(d.date, byDate, hourly, historyByDate);
    const [rating, score] = sapRate(low, high, d.cloudRange ? (d.cloudRange[0] + d.cloudRange[1]) / 2 * 100 : null);
    return { date: d.date, rating, score, nightLowC: low, highC: high };
  });
  // SapAdvisor.report note branches, verbatim logic.
  const warmSpell =
    upcoming.length >= 3 &&
    upcoming.slice(0, upcoming.length - 2).some((_, i) => {
      const w = upcoming.slice(i, i + 3);
      return w.length === 3 && w.every((d) => (d.lowC ?? 99) > 1.0) && w.filter((d) => (d.highC ?? 0) >= 13.0).length >= 2;
    });
  const month = Number(today.slice(5, 7));
  const note: SapNoteId | null =
    month >= 3 && warmSpell ? "warm_nights" :
    days.length > 0 && days.slice(0, 5).every((d) => (d.highC ?? 1) <= 0.0) ? "deep_freeze" :
    null;
  return { days, note };
}

/** SapAdvisor.nightBefore: hourly tonight, then the previous day's low, then observed history. */
function nightBefore(
  date: string,
  byDate: Map<string, DayPeriod>,
  hourly: HourPeriod[],
  historyByDate: Map<string, { minTC: number | null }>,
): number | null {
  const from = wallMs(`${addDays(date, -1)}T18:00`);
  const to = wallMs(`${date}T09:00`);
  const covering = hourly.filter((h) => wallMs(h.start) >= from && wallMs(h.start) < to && h.temperatureC != null);
  if (covering.length > 0) return Math.min(...covering.map((h) => h.temperatureC as number));
  const previous = byDate.get(addDays(date, -1));
  if (previous?.lowC != null) return previous.lowC;
  const observed = historyByDate.get(addDays(date, -1));
  return observed?.minTC ?? null;
}
