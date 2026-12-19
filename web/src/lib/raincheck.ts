// The web "Did it rain?" card. The mobile card (ui/.../RainCheckSection.kt, from
// core/.../outlook/Accuracy.kt RainCheck) pairs each finished day's measured rain with the
// chance the app had *recorded for that day* — a stateful log the stateless web has no
// equivalent of. Per the brief's fallback, we compare observed rain from /api/history against
// /api/forecast where the days overlap: today's observed total against today's forecast chance,
// and the card says so. The verdict wording is RainCheckSection's Day.verdict, verbatim.

import type { DayPeriod, HistoryResponse } from "./types";
import { addDays, todayDateInZone } from "./time";
import type { Formatter } from "./units";

/** Accuracy.kt RainCheck.MEASURABLE_MM: 0.01 inch. */
export const MEASURABLE_MM = 0.25;

export interface RainCheckDay {
  date: string;
  precipMm: number;
  rained: boolean;
}

export interface RainCheckResult {
  /** The verdict pair: observed day (today, in progress) and the forecast chance it's compared to. */
  today: { observedMm: number; chance: number; rained: boolean } | null;
  /** Yesterday, measured only — its forecast chance lived in the mobile app's log, which the web has no source for. */
  yesterdayMm: number | null;
  dots: RainCheckDay[];
  /** HomeScreen.kt only shows the card while the last measured day is within a few days. */
  fresh: boolean;
}

export function rainCheck(
  history: HistoryResponse | null,
  daily: DayPeriod[],
  timeZone: string | null | undefined,
): RainCheckResult | null {
  if (!history || history.days.length === 0) return null;
  const today = todayDateInZone(timeZone);
  const days = [...history.days].sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const todayObs = byDate.get(today);
  const yesterday = byDate.get(addDays(today, -1));
  const todayForecast = daily.find((d) => d.date === today);

  let todayPair: RainCheckResult["today"] = null;
  if (todayObs && todayForecast?.pop != null) {
    const mm = todayObs.precipMm ?? 0;
    todayPair = { observedMm: mm, chance: todayForecast.pop, rained: mm >= MEASURABLE_MM };
  }

  const latest = days[days.length - 1];
  return {
    today: todayPair,
    yesterdayMm: yesterday?.precipMm ?? null,
    dots: days.slice(-14).map((d) => ({
      date: d.date,
      precipMm: d.precipMm ?? 0,
      rained: (d.precipMm ?? 0) >= MEASURABLE_MM,
    })),
    fresh: latest.date >= addDays(today, -3),
  };
}

/** RainCheckSection.kt Day.verdict, with the web's available numbers. */
export function verdict(chance: number, rainMm: number, rained: boolean, f: Formatter): string {
  if (rained && chance >= 50) return `Rain was likely, and ${f.precipitation(rainMm)} fell`;
  if (rained && chance < 30) return `${f.precipitation(rainMm)} fell, with only a ${chance}% chance`;
  if (rained) return `${f.precipitation(rainMm)} fell, with a ${chance}% chance`;
  if (chance >= 50) return `Stayed dry, despite a ${chance}% chance`;
  if (chance < 30) return `Dry, as forecast (${chance}%)`;
  return `Stayed dry, with a ${chance}% chance`;
}
