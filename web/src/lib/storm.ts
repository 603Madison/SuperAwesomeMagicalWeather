// The web "Storm totals" card, in the spirit of the mobile ui/.../ExtraSections.kt StormSection
// fed by core/.../outlook/Precipitation.kt StormTotals. The mobile card groups hourly periods
// into the next *significant* storm (1" rain / 2" snow / 0.1" ice); the brief specifies
// cumulative 24/48/72 h windows for the web, which reads better in a desktop glance card and
// works off the same hourly numbers (the web keeps 36 h of hourly, so days 2–3 top up from
// /api/forecast daily totals, matching the mobile fallback that uses daily when hourly lacks amounts).

import type { DayPeriod, HistoryResponse, HourPeriod, RiversResponse, WeatherAlertItem } from "./types";
import { addDays, wallMs, nowWallMs, wallOfInstant } from "./time";
import { schoolRisk, storesRisk, type ClosureRisk } from "./closures";
import { driveForDay, type DriveWindow } from "./drive";
import { estimateFloodRisk, nearestRiverChange, type FloodRisk } from "./flood";
import {
  estimateMorningIce, estimateOutage, levelRank, snowOnGround,
  type MorningIce, type OutageLevel, type OutageRisk,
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
    const touched = new Set<string>();
    for (const h of inWindow) {
      const snowCm = h.snowCm ?? 0;
      const iceMm = h.iceMm ?? 0;
      if (snowCm < 0.05 && iceMm < 0.05) rain += h.precipMm ?? 0;
      snow += snowCm;
      ice += iceMm;
      touched.add(h.start.slice(0, 10));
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
      touched.add(d.date);
      if (d.maxGustKph != null && (gust == null || d.maxGustKph > gust)) gust = d.maxGustKph;
    }
    // The same pick rule the storm cockpit uses (stormWatch, the Barrington case: a silent grid
    // hourly against text-backed daily entries): the hourly-led sum whenever it says anything
    // for that hazard, the daily entries only when it is silent (2026-12-28 review: max() made
    // the estimate an upper bound).
    let dRain = 0;
    let dSnow = 0;
    let dIce = 0;
    for (const d of daily) {
      if (!touched.has(d.date)) continue;
      dSnow += d.snowCm ?? 0;
      dIce += d.iceMm ?? 0;
      dRain += (d.snowCm ?? 0) < 0.25 ? d.precipMm ?? 0 : 0; // fromDays split: a snow day's liquid is snow, not rain
    }
    windows.push({
      label: `${hours} h`,
      rainMm: pickTotal(rain, dRain),
      snowCm: pickTotal(snow, dSnow),
      iceMm: pickTotal(ice, dIce),
      gustKph: gust,
    });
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
  /** Next-36 h totals, contract units (snow cm, liquid/ice mm, gust kph). Per hazard these are
   *  the event's best-supported figure — the hourly sum when the grid says anything, the daily
   *  entries only when it is silent — see stormWatch.
   *  The strip and wind meters keep the raw hourly shape; only the numerals change. */
  snowCm: number;
  liquidMm: number;
  iceMm: number;
  /** Liquid not already carried by snow or ice — the totals row's Rain numeral, same pick rule. */
  rainMm: number;
  gustKph: number | null;
  triggered: boolean;
}

/** Rain an hour adds to the rain numeral: 0 once snow or ice is falling (the phone's StormV2.kt
 *  rainOf; contract units: depth mm ≥ 0.5 → cm ≥ 0.05). */
export function rainOfHour(h: HourPeriod): number {
  if ((h.snowCm ?? 0) >= 0.05 || (h.iceMm ?? 0) >= 0.05) return 0;
  return h.precipMm ?? 0;
}

/**
 * Totals over the next 36 h of /api/forecast hourly, per hazard the better-supported figure:
 * the hourly sum when the grid says anything for that hazard, otherwise the sum of the DAILY
 * entries for the dates the window touches — the phone's StormV2.totals rule, mirrored
 * (shared/.../ui/home/StormCard2.kt). WHY (Barrington NH, 2026-12-23): NWS gridpoint
 * quantitativePrecipitation can be null/zeroed while the period text promises "rainfall amounts
 * between 1 and 2 inches possible"; the server fills the daily entries from that prose
 * (server/.../TextAmounts.kt, mirroring the mobile GridData.enrichFromText) but the hourly series
 * stays grid-sourced, so a sums-of-hourly card read 0. 2026-12-28 review: this used to be
 * max(hourly, daily), an upper bound — the daily entries cover whole 06:00–06:00 days (rain
 * outside the event included). When the grid has numbers for the event, those are the estimate
 * (hourly 30 vs daily 50.8 → 30). Trigger thresholds test these same totals, so a
 * prose-promised storm over a silent grid still promotes the card.
 */
export function stormWatch(hourly: HourPeriod[], daily: DayPeriod[], timeZone: string | null | undefined): StormWatch {
  const nowWall = nowWallMs(timeZone);
  // StormTotals' own future test: an hour counts when it hasn't fully elapsed and starts
  // inside the window.
  const hours = hourly.filter((h) => wallMs(h.start) + 3_600_000 > nowWall && wallMs(h.start) < nowWall + STORM2_HOURS * 3_600_000);
  let snowH = 0;
  let liquidH = 0;
  let iceH = 0;
  let rainH = 0;
  let gustKph: number | null = null;
  for (const h of hours) {
    snowH += h.snowCm ?? 0;
    liquidH += h.precipMm ?? 0; // contract liquid (NWS quantitativePrecipitation), snow included
    iceH += h.iceMm ?? 0;
    rainH += rainOfHour(h);
    if (h.windGustKph != null && (gustKph == null || h.windGustKph > gustKph)) gustKph = h.windGustKph;
  }
  // The daily side of the max: /api/forecast carries text-backed precipMm/snowCm and day/night
  // parts; sum the entries whose date the window touches. Rain skips snow-bearing days, the
  // phone's StormTotals.fromDays split (depth 2.5 mm = 0.25 cm).
  const touched = new Set(hours.map((h) => h.start.slice(0, 10)));
  let snowD = 0;
  let liquidD = 0;
  let iceD = 0;
  let rainD = 0;
  for (const d of daily) {
    if (!touched.has(d.date)) continue;
    snowD += d.snowCm ?? 0;
    liquidD += d.precipMm ?? 0;
    iceD += d.iceMm ?? 0;
    if ((d.snowCm ?? 0) < 0.25) rainD += d.precipMm ?? 0;
  }
  const snowCm = pickTotal(snowH, snowD);
  const liquidMm = pickTotal(liquidH, liquidD);
  const iceMm = pickTotal(iceH, iceD);
  return {
    hours,
    snowCm,
    liquidMm,
    iceMm,
    rainMm: pickTotal(rainH, rainD),
    gustKph,
    triggered:
      snowCm >= STORM2_TRIGGER.snowCm ||
      liquidMm >= STORM2_TRIGGER.liquidMm ||
      iceMm >= STORM2_TRIGGER.iceMm ||
      (gustKph != null && gustKph >= STORM2_TRIGGER.gustKph),
  };
}

/** StormV2.totals' pick: the hourly figure when it says anything (> 0), else the days' amount. */
export const pickTotal = (hourly: number, fromDays: number): number => (hourly > 0 ? hourly : fromDays);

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
 * Which morning the storm card's closure and drive chips speak about — mirroring the phone's
 * rule (shared/.../StormCard2.kt StormV2.view: `storm.days.filter { it > today }.minOrNull()
 * ?: storm.days.maxOrNull() ?: today`): the first storm day AFTER today, or the storm's own
 * (last) day when the event is fully today, falling back to today itself. School delays and
 * road state are morning questions; the outage and flood chips are not — see stormRiskDays.
 * One small exported helper on purpose — the mobile author expects this may later move into
 * core as StormV2.morningFor, whereupon this becomes the port's re-export.
 */
export function stormMorningFor(stormDays: string[], today: string): string {
  const sorted = [...stormDays].sort();
  return sorted.find((d) => d > today) ?? sorted[sorted.length - 1] ?? today;
}

/**
 * Which days the outage and flood chips grade — the phone's 2026-12-24 rule: the storm's
 * REMAINING days (>= today). The totals strip speaks for the whole event, so a chip must never
 * read below a day panel of a day inside the same card (Portsmouth: the card said "Elevated"
 * off tomorrow while today's panel said "Very high" inside one Flood Watch window).
 */
export function stormRiskDays(stormDays: string[], today: string): string[] {
  const picked = [...stormDays].sort().filter((d) => d >= today);
  return picked.length > 0 ? picked : [stormMorningFor(stormDays, today)];
}

/** The phone's `maxWithOrNull(compareBy(level, score))` over the candidates (first wins ties). */
export function worstRisk<R extends { level: OutageLevel; score: number }>(risks: (R | null | undefined)[]): R | null {
  let best: R | null = null;
  for (const r of risks) {
    if (r == null) continue;
    if (best == null) { best = r; continue; }
    const byLevel = levelRank[r.level] - levelRank[best.level];
    if (byLevel > 0 || (byLevel === 0 && r.score > best.score)) best = r;
  }
  return best;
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
  // The phone's StormCard2 / StormV2.mornings use DriveAbility.forDay: the day's own strip, its
  // standing-snow ledger seeded from 18:00 the evening before, like the closure rows beside it
  // (an evening dump must not read "Roads looking fine" while closures read SHUT).
  const drive = driveForDay(day.date, hourly, zone)?.windows ?? [];
  // The gauge's 6 h change is a NOW reading: it raises today's flood risk only (2026-12-28
  // review: it used to raise every forecast day). StormV2.mornings' `today`, the place's date.
  const today = wallOfInstant(new Date(nowMs), zone).slice(0, 10);
  const river = day.date === today ? nearestRiverChange(rivers?.gages ?? []) : null;
  const flood = estimateFloodRisk(day, hourly, history, alerts, zone, river);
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
