// Port of the mobile core/.../outlook/Drying.kt (DryingAdvisor): how well laundry dries on a
// line, hour by hour — evaporation from the vapor-pressure deficit, a moderate breeze, and
// sunshine. Inputs here are the web's hourly rows: humidity and sky cover arrive as 0..1
// fractions, converted to the percents the Kotlin works in.

import type { DayPeriod, HourPeriod } from "./types";
import { nowWallMs, todayDateInZone, wallMs } from "./time";
import { cToF, kphToMph } from "./units";

export type DryingBlocker = "freezing" | "rain" | "damp" | "night";

export interface DryingHour {
  start: string;
  index: number;
  blocker: DryingBlocker | null;
}

export interface DryingWindow {
  start: string;
  end: string;
  index: number;
  hoursToDry: number;
}

export interface DryingDay {
  date: string;
  score: number;
  blocker: DryingBlocker | null;
}

export interface DryingReport {
  hours: DryingHour[];
  best: DryingWindow | null;
  nextRain: string | null;
  nextRainChance: number | null;
  days: DryingDay[];
}

/** DryingAdvisor.es: saturation vapor pressure, kPa. */
const es = (c: number) => 0.6108 * Math.exp((17.27 * c) / (c + 237.3));

/** DryingAdvisor.index; humidity and sky arrive as 0..1 fractions from the contract. */
export function dryingIndex(
  tempC: number | null,
  humidity: number | null,
  windKph: number | null,
  sky: number | null,
  chance: number | null,
  precipMm: number | null,
  daytime: boolean,
): [number, DryingBlocker | null] {
  if (tempC == null) return [0, null];
  if (cToF(tempC) <= 32.0) return [0, "freezing"];
  if ((chance ?? 0) >= 50 || (precipMm ?? 0) >= 0.2) return [0, "rain"];
  const rh = humidity != null ? humidity * 100 : 65.0;
  const vpd = es(tempC) * (1 - rh / 100.0);
  let score = Math.min(1.0, vpd / 1.6) * 55;
  const wind = windKph != null ? kphToMph(windKph) : 5.0;
  score += wind <= 22 ? 25.0 * (Math.min(wind, 12.0) / 12.0) : Math.max(0, 25 - (wind - 22) * 2);
  if (daytime) score += 20.0 * (1 - (sky != null ? sky * 100 : 50) / 100.0);
  score -= (chance ?? 0) * 0.4;
  if (cToF(tempC) < 40) score *= 0.6; // near freezing, drying slows to a crawl
  let blocker: DryingBlocker | null = rh >= 90 ? "damp" : !daytime ? "night" : null;
  if (blocker === "damp") score = Math.min(score, 15.0);
  return [Math.max(0, Math.min(100, Math.round(score))), blocker];
}

/** DryingAdvisor.hoursToDry: rough time for a load of cotton. */
export const hoursToDry = (index: number) => 1.5 + 10 * Math.pow(Math.max(0, 1 - index / 100), 1.5);

/** DryingAdvisor.report; `nowWall` is the place-now in wall ms so hour math stays in wall space. */
export function dryingReport(hourly: HourPeriod[], daily: DayPeriod[], timeZone: string | null | undefined): DryingReport | null {
  if (hourly.length === 0) return null;
  const nowWall = nowWallMs(timeZone);
  const upcoming = hourly.filter((h) => wallMs(h.start) + 3_600_000 > nowWall);
  const hours: DryingHour[] = upcoming.slice(0, 48).map((h) => {
    const [index, blocker] = dryingIndex(h.temperatureC, h.humidity, h.windSpeedKph, h.skyCover, h.precipProb, h.precipMm, h.isDay);
    return { start: h.start, index, blocker };
  });
  const next = upcoming
    .filter((h) => wallMs(h.start) < nowWall + 24 * 3_600_000)
    .find((h) => (h.precipProb ?? 0) >= 40 || (h.precipMm ?? 0) >= 0.2 || (h.thunderProb ?? 0) >= 20);
  return { hours, best: bestDryingWindow(hours, timeZone), nextRain: next?.start ?? null, nextRainChance: next?.precipProb ?? null, days: dayScores(daily, timeZone) };
}

/** DryingAdvisor.bestWindow: runs of good daytime hours long enough to dry a load; today wins ties. */
function bestDryingWindow(hours: DryingHour[], timeZone: string | null | undefined): DryingWindow | null {
  const runs: DryingHour[][] = [];
  let current: DryingHour[] = [];
  for (const h of hours) {
    if (h.index >= 45 && h.blocker == null) current.push(h);
    else {
      if (current.length > 0) runs.push(current);
      current = [];
    }
  }
  if (current.length > 0) runs.push(current);
  const windows = runs.flatMap((run) => {
    const avg = Math.round(run.reduce((s, h) => s + h.index, 0) / run.length);
    const need = hoursToDry(avg);
    if (run.length < need) return [];
    // Kotlin: end = last.time.plusHours(1) — add the hour in wall space (see lib/time.ts).
    const end = new Date(wallMs(run[run.length - 1].start) + 3_600_000);
    const pad = (x: number) => String(x).padStart(2, "0");
    const endIso = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}T${pad(end.getHours())}:00`;
    return [{ start: run[0].start, end: endIso, index: avg, hoursToDry: need }];
  });
  if (windows.length === 0) return null;
  let best = windows[0];
  for (const w of windows) if (w.index > best.index) best = w;
  const today = todayDateInZone(timeZone);
  const todayBest = windows.filter((w) => w.start.slice(0, 10) === today).reduce<DryingWindow | null>((a, w) => (!a || w.index > a.index ? w : a), null);
  return todayBest != null && todayBest.index >= best.index - 10 ? todayBest : best;
}

/** DryingAdvisor.dayScore per daily period; precipMm/10 mirrors the Kotlin's per-hour approximation. */
function dayScores(daily: DayPeriod[], timeZone: string | null | undefined): DryingDay[] {
  const today = todayDateInZone(timeZone);
  return daily
    .filter((d) => d.date >= today)
    .slice(0, 7)
    .map((d) => {
      if (d.highC != null && cToF(d.highC) <= 32.0) return { date: d.date, score: 0, blocker: "freezing" as const };
      const mean = d.highC != null && d.lowC != null ? (d.highC + d.lowC) / 2 : d.highC ?? d.lowC;
      const humidity = d.humidityRange ? (d.humidityRange[0] + d.humidityRange[1]) / 2 : null;
      const sky = d.cloudRange ? (d.cloudRange[0] + d.cloudRange[1]) / 2 : null;
      const [score, blocker] = dryingIndex(mean, humidity, d.day?.windSpeedKph ?? null, sky, d.pop, (d.precipMm ?? 0) / 10, true);
      return { date: d.date, score, blocker };
    });
}
