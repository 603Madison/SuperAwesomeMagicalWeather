// The web "Storm totals" card, in the spirit of the mobile ui/.../ExtraSections.kt StormSection
// fed by core/.../outlook/Precipitation.kt StormTotals. The mobile card groups hourly periods
// into the next *significant* storm (1" rain / 2" snow / 0.1" ice); the brief specifies
// cumulative 24/48/72 h windows for the web, which reads better in a desktop glance card and
// works off the same hourly numbers (the web keeps 36 h of hourly, so days 2–3 top up from
// /api/forecast daily totals, matching the mobile fallback that uses daily when hourly lacks amounts).

import type { DayPeriod, HistoryResponse, HourPeriod, RiversResponse, WeatherAlertItem } from "./types";
import { addDays, wallMs, nowWallMs } from "./time";
import { schoolRisk, storesRisk, type ClosureRisk } from "./closures";
import { driveHourly, driveWindows, type DriveWindow } from "./drive";
import { estimateFloodRisk, nearestRiverChange, type FloodRisk } from "./flood";
import {
  estimateMorningIce, estimateOutage, snowOnGround, type MorningIce, type OutageRisk,
} from "./hazards";

export interface StormWindow {
  label: "24 h" | "48 h" | "72 h";
  rainMm: number;
  /** Snow in cm (contract units). */
  snowCm: number;
  iceMm: number;
  gustKph: number | null;
}

export interface StormTotals {
  windows: StormWindow[];
  /** The same numbers for the whole outlook, for the header line. */
  anyPrecip: boolean;
}

/** ExtraSections.kt visibility thresholds: snow ≥ 2.5 mm(0.25 cm), ice ≥ 0.25 mm, rain ≥ 1.0 mm. */
export function showSnow(cm: number): boolean { return cm * 10 >= 2.5; }
export function showIce(mm: number): boolean { return mm >= 0.25; }
export function showRain(mm: number): boolean { return mm >= 1.0; }

/**
 * Sums over the next 24/48/72 hours: hourly where it reaches (36 h of coverage), then whole
 * daily periods for the remainder. Rain counts liquid from hours without snow/ice like
 * StormTotals.fromHours does, so a snowfall isn't double-counted as rain.
 */
export function stormTotals(hourly: HourPeriod[], daily: DayPeriod[], timeZone: string | null | undefined): StormTotals | null {
  if (hourly.length === 0 && daily.length === 0) return null;
  const nowWall = nowWallMs(timeZone);
  const covered = wallMs(hourly[hourly.length - 1]?.start ?? "") + 3_600_000; // end of the last hour
  const windows: StormWindow[] = [];

  for (const hours of [24, 48, 72] as const) {
    const limit = nowWall + hours * 3_600_000;
    const inWindow = hourly.filter((h) => wallMs(h.start) + 3_600_000 > nowWall && wallMs(h.start) < limit);
    let rain = 0;
    let snow = 0;
    let ice = 0;
    let gust: number | null = null;
    for (const h of inWindow) {
      const snowCm = h.snowCm ?? 0;
      const iceMm = h.iceMm ?? 0;
      if (snowCm < 0.05 && iceMm < 0.05) rain += h.precipMm ?? 0;
      snow += snowCm;
      ice += iceMm;
      if (h.windGustKph != null && (gust == null || h.windGustKph > gust)) gust = h.windGustKph;
    }
    // Whole days past the hourly's reach: add their daily totals (the boundary day stays with
    // the hourly slice so nothing is double-counted).
    for (const d of daily) {
      const dayStart = wallMs(`${d.date}T00:00`);
      if (dayStart >= limit) break;
      if (dayStart < covered) continue;
      rain += d.precipMm ?? 0;
      snow += d.snowCm ?? 0;
      ice += d.iceMm ?? 0;
      if (d.maxGustKph != null && (gust == null || d.maxGustKph > gust)) gust = d.maxGustKph;
    }
    windows.push({ label: `${hours} h`, rainMm: rain, snowCm: snow, iceMm: ice, gustKph: gust });
  }

  const anyPrecip = windows.some(
    (w) => showRain(w.rainMm) || showSnow(w.snowCm) || showIce(w.iceMm),
  );
  return { windows, anyPrecip };
}

// ---------- storm tracker v2 (issue #26) ----------

/** The StormCard2 trigger (issue #26): any of these in the next 36 h promotes the quiet
 * totals card to the full storm card. (5 cm ≈ 2", 12.7 mm = 0.5", 2.5 mm ≈ 0.1", 64 kph = 40 mph.) */
export const STORM2_TRIGGER = { snowCm: 5, liquidMm: 12.7, iceMm: 2.5, gustKph: 64 } as const;
export const STORM2_HOURS = 36;

export interface StormWatch {
  /** The future hourly slice (≤36 h, chronological) every storm-v2 surface reads. */
  hours: HourPeriod[];
  /** Next-36 h totals, contract units (snow cm, liquid/ice mm, gust kph). */
  snowCm: number;
  liquidMm: number;
  iceMm: number;
  gustKph: number | null;
  triggered: boolean;
}

/** Totals over the next 36 h of /api/forecast hourly + the ≥-threshold trigger check. */
export function stormWatch(hourly: HourPeriod[], timeZone: string | null | undefined): StormWatch {
  const nowWall = nowWallMs(timeZone);
  // StormTotals' own future test: an hour counts when it hasn't fully elapsed and starts
  // inside the window.
  const hours = hourly.filter((h) => wallMs(h.start) + 3_600_000 > nowWall && wallMs(h.start) < nowWall + STORM2_HOURS * 3_600_000);
  let snowCm = 0;
  let liquidMm = 0;
  let iceMm = 0;
  let gustKph: number | null = null;
  for (const h of hours) {
    snowCm += h.snowCm ?? 0;
    liquidMm += h.precipMm ?? 0; // contract liquid (NWS quantitativePrecipitation), snow included
    iceMm += h.iceMm ?? 0;
    if (h.windGustKph != null && (gustKph == null || h.windGustKph > gustKph)) gustKph = h.windGustKph;
  }
  return {
    hours,
    snowCm,
    liquidMm,
    iceMm,
    gustKph,
    triggered:
      snowCm >= STORM2_TRIGGER.snowCm ||
      liquidMm >= STORM2_TRIGGER.liquidMm ||
      iceMm >= STORM2_TRIGGER.iceMm ||
      (gustKph != null && gustKph >= STORM2_TRIGGER.gustKph),
  };
}

/** One sustained-wind run: hours is run length × step, from/to are place-wall strings. */
export interface GustRunSpan {
  thresholdKph: number;
  hours: number;
  fromWall: string;
  toWall: string;
}

/**
 * The longest consecutive run at/over each threshold (40 = "windy", 64 = the trigger, 40 mph),
 * over the watched hours — the segmented wind-persistence meter's data.
 */
export function gustRuns(hours: HourPeriod[], thresholds = [40, 64]): GustRunSpan[] {
  if (hours.length === 0) return [];
  const step = stepHoursLocal(hours);
  const out: GustRunSpan[] = [];
  for (const threshold of thresholds) {
    let best: { i: number; len: number } | null = null;
    let runStart = -1;
    for (let i = 0; i <= hours.length; i++) {
      const inRun = i < hours.length && (hours[i].windGustKph ?? 0) >= threshold;
      if (inRun && runStart < 0) runStart = i;
      if (!inRun && runStart >= 0) {
        const len = i - runStart;
        if (!best || len > best.len) best = { i: runStart, len };
        runStart = -1;
      }
    }
    if (best) {
      out.push({
        thresholdKph: threshold,
        hours: best.len * step,
        fromWall: hours[best.i].start,
        toWall: addHoursWall(hours[best.i + best.len - 1].start, step),
      });
    }
  }
  return out;
}

/** An hour the storm actually touches — the phone's StormV2.windowLine marker test (issue #26,
 * one-logic rule): any falling snow or ice, at least a millimetre of rain, or gusts at 40 kph. */
export function stormNotable(h: HourPeriod): boolean {
  return (h.snowCm ?? 0) > 0 || (h.iceMm ?? 0) > 0 || (h.precipMm ?? 0) >= 1 || (h.windGustKph ?? 0) >= 40;
}

/**
 * Which morning the storm card's chips speak about — mirroring the phone's rule (shared/.../
 * StormCard2.kt StormV2.view: `storm.days.filter { it > today }.minOrNull() ?: storm.days.maxOrNull()
 * ?: today`): the first storm day AFTER today, or the storm's own (last) day when the event is
 * fully today, falling back to today itself. One small exported helper on purpose — the mobile
 * author expects this may later move into core as StormV2.morningFor, whereupon this becomes the
 * port's re-export.
 */
export function stormMorningFor(stormDays: string[], today: string): string {
  const sorted = [...stormDays].sort();
  return sorted.find((d) => d > today) ?? sorted[sorted.length - 1] ?? today;
}

/** First → last hour of the storm (see stormNotable). */
export function stormSpan(hours: HourPeriod[]): { fromWall: string; toWall: string } | null {
  const notable = hours.filter(stormNotable);
  if (notable.length === 0) return null;
  return { fromWall: notable[0].start, toWall: addHoursWall(notable[notable.length - 1].start, stepHoursLocal(hours)) };
}

/** Everything the storm-v2 surfaces need for one day, in the mobile dependency order
 * (outage → morning ice → closures, drive straight off the hourly strip). */
export interface Storm2Day {
  date: string;
  outage: OutageRisk;
  ice: MorningIce | null;
  school: ClosureRisk;
  stores: ClosureRisk;
  drive: DriveWindow[];
  /** The third risk chip (FloodRisk.kt); the riverine term comes from /api/rivers. */
  flood: FloodRisk;
}

export function storm2Day(
  day: DayPeriod,
  daily: DayPeriod[],
  hourly: HourPeriod[],
  alerts: WeatherAlertItem[],
  history: HistoryResponse | null,
  zone: string | null,
  rivers: RiversResponse | null = null,
  nowMs = Date.now(),
): Storm2Day {
  const outage = estimateOutage(day, alerts, zone);
  const index = daily.findIndex((d) => d.date === day.date);
  const previous = index > 0 ? daily[index - 1] : null;
  const ice = estimateMorningIce(day, previous, hourly, zone, snowOnGround(day.date, history, daily), nowMs);
  // Back-to-back days: the calendar neighbours the contract carries (Closures.stores' `adjacent`).
  const adjacent = daily.filter((d) => d.date === addDays(day.date, -1) || d.date === addDays(day.date, 1));
  const school = schoolRisk(day, hourly, ice, zone);
  const stores = storesRisk(day, hourly, adjacent, outage, ice, zone);
  // The phone's StormCard2 mirrors DriveAbility.report per CALENDAR DAY: the standing-snow
  // ledger restarts at midnight from that day's hours alone (shared/.../StormCard2.kt
  // `driveHours = hourly.filter { it.time.atZone(zone).toLocalDate() == dayDate }`).
  const dayHours = hourly.filter((h) => h.start.slice(0, 10) === day.date);
  const drive = dayHours.length > 0 ? driveWindows(day.date, driveHourly(dayHours), zone) : [];
  const flood = estimateFloodRisk(day, hourly, history, alerts, zone, nearestRiverChange(rivers?.gages ?? []));
  return { date: day.date, outage, ice, school, stores, drive, flood };
}

/** time.stepHours is private to hazards.ts; the storm window is hourly, so at least 1. */
function stepHoursLocal(hours: HourPeriod[]): number {
  if (hours.length < 2) return 1;
  return Math.max(Math.round((wallMs(hours[1].start) - wallMs(hours[0].start)) / 3_600_000), 1);
}

/** Place-wall time + n hours (wallMs's browser-local pairing, same convention as lib/storm). */
function addHoursWall(wall: string, hours: number): string {
  const d = new Date(wallMs(wall) + hours * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
