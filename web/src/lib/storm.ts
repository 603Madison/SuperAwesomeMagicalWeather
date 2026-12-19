// The web "Storm totals" card, in the spirit of the mobile ui/.../ExtraSections.kt StormSection
// fed by core/.../outlook/Precipitation.kt StormTotals. The mobile card groups hourly periods
// into the next *significant* storm (1" rain / 2" snow / 0.1" ice); the brief specifies
// cumulative 24/48/72 h windows for the web, which reads better in a desktop glance card and
// works off the same hourly numbers (the web keeps 36 h of hourly, so days 2–3 top up from
// /api/forecast daily totals, matching the mobile fallback that uses daily when hourly lacks amounts).

import type { DayPeriod, HourPeriod } from "./types";
import { wallMs, nowWallMs } from "./time";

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
