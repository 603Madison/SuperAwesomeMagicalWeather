import type { Nowcast } from "./types";
import { clock, wallMinutes } from "./time";
import type { HourPeriod } from "./types";
import { use24Hour } from "./time";

const WET_MM = 0.1; // Headline.kt: 0.1 mm in a 15-minute step counts as wet (same as the rain-start notification)
const HEAVY_MM = 2.5; // Headline.kt: "heavy at times" above this in one 15-min step

/** "3:15 PM" for a unix-seconds instant, in the place's zone (clock() formats wall strings). */
function formatEpoch(seconds: number, timeZone: string | null | undefined): string {
  const date = new Date(seconds * 1000);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timeZone ?? undefined, hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date);
  const [h, m] = parts.split(":").map(Number);
  return use24Hour() ? `${parts}` : `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function noun(steps: { mm: number; cm: number }[]): string {
  const snow = steps.reduce((s, x) => s + x.cm, 0);
  const liquid = steps.reduce((s, x) => s + x.mm, 0);
  if (snow > 0 && snow >= liquid * 0.8) return "Snow";
  if (snow > 0) return "Wintry mix";
  return "Rain";
}

const roundTo5 = (minutes: number) => Math.max(5, Math.round((minutes + 2) / 5) * 5);

/**
 * The mobile "Rain in about 20 min" line, derived client-side from /api/nowcast exactly like
 * core/.../outlook/Headline.kt nearTerm(): starting, ending, or continuing within two hours.
 */
export function nowcastHeadline(nowcast: Nowcast | null, timeZone: string | null | undefined): string | null {
  if (!nowcast) return null;
  const now = Date.now() / 1000;
  const steps = nowcast.time
    .map((t, i) => ({ t, mm: nowcast.precipMm[i] ?? 0, cm: nowcast.snowCm[i] ?? 0 }))
    .filter((s) => s.t + 900 > now && s.t <= now + 7200)
    .sort((a, b) => a.t - b.t);
  if (steps.length < 2) return null;
  const heavyOf = (list: { mm: number; cm: number }[]) => (list.some((s) => s.mm >= HEAVY_MM) ? ", heavy at times" : "");
  if (steps[0].mm < WET_MM) {
    const start = steps.find((s) => s.mm >= WET_MM);
    if (!start) return null;
    const after = steps.filter((s) => s.t >= start.t);
    const minutes = Math.max(0, Math.round((start.t - now) / 60));
    if (minutes <= 50) return `${noun(after)} in about ${roundTo5(minutes)} min${heavyOf(after)}.`;
    return `${noun(after)} from about ${formatEpoch(start.t, timeZone)}${heavyOf(after)}.`;
  }
  const stop = steps.find((s) => s.mm < WET_MM);
  if (!stop) return `${noun(steps)} continuing for the next two hours.`;
  return `${noun(steps.filter((s) => s.t < stop.t))} ending around ${formatEpoch(stop.t, timeZone)}.`;
}

/**
 * The hero's "Wear:" line, ported from core/.../outlook/WhatToWear.advise with NORMAL comfort:
 * feels-like temperature over the next hours, plus umbrella/boots, windproof and sunscreen notes.
 * `nowWallMinutes` is the current minutes-since-midnight at the place (nowMinutesInZone).
 */
export function wearLine(hourly: HourPeriod[], nowWallMinutes: number, uvMax: number | null): string | null {
  const window = hourly.slice(0, 10);
  const feels = window.map((h) => h.feelsLikeC ?? h.temperatureC).filter((t): t is number => t != null);
  if (feels.length === 0) return null;
  const low = Math.min(...feels);
  const high = Math.max(...feels);
  const base =
    low >= 24 ? "T-shirt weather" :
    low >= 18 ? "Light layers" :
    low >= 12 ? "Light jacket" :
    low >= 5 ? "Jacket" :
    low >= -2 ? "Warm coat" :
    low >= -15 ? "Winter coat, hat and gloves" : "Heavy coat, hat, gloves and a face cover";
  const extras: string[] = [];
  if (high - low >= 10 && low < 18) extras.push("layers you can shed");
  const first = window[0] ? wallMinutes(window[0].start) : nowWallMinutes;
  const wetIdx = window.findIndex((h) => (h.precipProb ?? 0) >= 50);
  if (wetIdx >= 0) {
    const snowy = window.reduce((s, h) => s + (h.snowCm ?? 0), 0) >= 10;
    const item = snowy ? "boots" : "umbrella";
    // Periods are hourly: the wet hour's distance from now decides "umbrella" vs "after 3 PM".
    const wetFromNow = first + wetIdx * 60 - nowWallMinutes;
    extras.push(wetFromNow > 60 ? `${item} after ${clock(window[wetIdx].start)}` : item);
  }
  if (window.some((h) => (h.windGustKph ?? 0) >= 50) && low >= -2) extras.push("something windproof");
  if ((uvMax ?? 0) >= 6) extras.push("sunscreen");
  return [base, ...extras.slice(0, 2)].join(" · ");
}
