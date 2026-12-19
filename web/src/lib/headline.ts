import type { DayPeriod, HourPeriod, Nowcast } from "./types";
import { clock, hourLabel, todayDateInZone, wallMs, nowWallMs, addDays, wallStamp, wallOfInstant } from "./time";
import type { Formatter } from "./units";

// Port of the mobile core/.../outlook/Headline.kt (TodayHeadline) and the near-term rules
// shared with core/.../outlook/Precipitation.kt (NextRain, RainSoonDetector). The hero shows
// up to three sentences: nowcast, rain window (or "Dry…"), gusts, frost, tomorrow's change.

const WET_MM = 0.1; // Headline.kt: 0.1 mm in a 15-minute step counts as wet (same as the rain-start notification)
const HEAVY_MM = 2.5; // Headline.kt: "heavy at times" above this in one 15-min step
const GUSTY_KPH = 56; // Headline.kt: about 35 mph
const BIG_CHANGE_C = 6; // Headline.kt: a change in the high this big (about 11 °F) is worth a sentence
const MILD_HIGH_C = 4; // Headline.kt: frost only matters after a mild day; in midwinter every night freezes

/** "3:15 PM" for a unix-seconds instant, in the place's zone (clock() formats wall strings). */
function formatEpoch(seconds: number, timeZone: string | null | undefined): string {
  return clock(wallOfInstant(new Date(seconds * 1000), timeZone));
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

type PrecipKind = "Rain" | "Snow" | "Wintry mix";

/** Precipitation.kindOf, on the contract's condition strings (the web's wintry_mix covers sleet/freezing rain). */
function kindOf(conditions: (string | null)[], snowCm: number, liquidMm: number): PrecipKind {
  const SNOWY = ["snow", "blizzard"];
  const MIXED = ["wintry_mix"];
  const otherPrecip = conditions.filter((c) => c && ["rain", "showers", "thunderstorm"].includes(c));
  if (conditions.some((c) => c && MIXED.includes(c))) return "Wintry mix";
  if (conditions.some((c) => c && SNOWY.includes(c)) && otherPrecip.length > 0) return "Wintry mix";
  if (conditions.some((c) => c && SNOWY.includes(c))) return "Snow";
  if (snowCm > 0 && liquidMm > 0 && snowCm * 10 < liquidMm * 5) return "Wintry mix";
  if (snowCm > 0) return "Snow";
  return "Rain";
}

interface RainWindow {
  startIso: string;
  endIso: string | null;
  chance: number;
  kind: PrecipKind;
  ongoing: boolean;
}

/** Precipitation.NextRain.find on the web's hourly rows (wall times + nowWallMs compare space). */
function nextRain(hourly: HourPeriod[], nowWall: number, lookAheadMs: number): RainWindow | null {
  const LIKELY = 50; // NextRain.LIKELY
  const ENDS_BELOW = 30; // NextRain.ENDS_BELOW
  const hours = hourly.filter((h) => wallMs(h.start) + 3_600_000 > nowWall && wallMs(h.start) < nowWall + lookAheadMs);
  const first = hours.findIndex((h) => (h.precipProb ?? 0) >= LIKELY);
  if (first < 0) return null;
  const run: HourPeriod[] = [];
  for (let i = first; i < hours.length && (hours[i].precipProb ?? 0) >= ENDS_BELOW; i++) run.push(hours[i]);
  const after = hours[first + run.length];
  return {
    startIso: hours[first].start,
    endIso: after?.start ?? null,
    chance: Math.max(...run.map((h) => h.precipProb ?? 0)),
    kind: kindOf(run.map((h) => h.condition), run.reduce((s, h) => s + (h.snowCm ?? 0), 0), run.reduce((s, h) => s + (h.precipMm ?? 0), 0)),
    ongoing: wallMs(hours[first].start) <= nowWall,
  };
}

/**
 * The hero's headline sentences, the mobile TodayHeadline.write order, minus MyTimes (the web
 * stores no personal times): nowcast line, next rain window or "Dry for the next 18 hours.",
 * strong gusts, tonight's frost after a mild day, and tomorrow's big temperature change.
 */
export function todayHeadline(
  hourly: HourPeriod[],
  daily: DayPeriod[],
  nowcast: Nowcast | null,
  timeZone: string | null | undefined,
  f: Formatter,
  maxSentences = 3,
): string[] {
  const sentences: string[] = [];
  const nowWall = nowWallMs(timeZone);
  const soon = nowcastHeadline(nowcast, timeZone);
  if (soon) sentences.push(soon);

  const rain = nextRain(hourly, nowWall, 18 * 3_600_000);
  // Headline.kt: the 15-minute line already covers rain that starts or stops in the next two hours.
  const coveredBySoon = soon != null && rain != null && wallMs(rain.startIso) < nowWall + 2 * 3_600_000;
  if (rain && !coveredBySoon) {
    const endMs = rain.endIso != null ? wallMs(rain.endIso) : wallMs(rain.startIso) + 18 * 3_600_000;
    const window = hourly.filter((h) => wallMs(h.start) >= wallMs(rain.startIso) && wallMs(h.start) < endMs);
    const snowCm = window.reduce((s, h) => s + (h.snowCm ?? 0), 0);
    const liquid = window.reduce((s, h) => s + (h.precipMm ?? 0), 0);
    const amount =
      rain.kind === "Snow" && snowCm >= 0.5 ? `, about ${f.snow(snowCm)}` :
      rain.kind !== "Snow" && liquid >= 1 ? `, about ${f.precipitation(liquid)}` : "";
    sentences.push(
      rain.ongoing && rain.endIso ? `${rain.kind} until about ${hourLabel(rain.endIso)}${amount}.` :
      rain.ongoing ? `${rain.kind} through the next 18 hours${amount}.` :
      `${rain.kind} from ${hourLabel(rain.startIso)}${amount}.`,
    );
  } else if (!rain && !soon && hourly.some((h) => wallMs(h.start) > nowWall)) {
    sentences.push("Dry for the next 18 hours.");
  }

  // TodayHeadline.gusts.
  const gusty = hourly
    .filter((h) => wallMs(h.start) + 3_600_000 > nowWall && wallMs(h.start) < nowWall + 12 * 3_600_000 && (h.windGustKph ?? 0) >= GUSTY_KPH)
    .reduce<HourPeriod | null>((best, h) => (!best || (h.windGustKph ?? 0) > (best.windGustKph ?? 0) ? h : best), null);
  if (gusty?.windGustKph != null) sentences.push(`Gusts to ${f.windSpeed(gusty.windGustKph)} around ${hourLabel(gusty.start)}.`);

  // TodayHeadline.frost: freezing tonight after a day above about 39 °F.
  const localHour = Number(wallStamp(timeZone).slice(11, 13));
  const today = todayDateInZone(timeZone);
  const morningWall = wallMs(`${(localHour < 5 ? today : addDays(today, 1))}T09:00`);
  const nightTemps = hourly
    .filter((h) => wallMs(h.start) > nowWall && wallMs(h.start) < morningWall && h.temperatureC != null)
    .map((h) => h.temperatureC as number);
  const low = nightTemps.length ? Math.min(...nightTemps) : null;
  const todayHigh =
    daily.find((d) => d.date === today)?.highC ??
    Math.max(...hourly.filter((h) => wallMs(h.start) < nowWall + 6 * 3_600_000).map((h) => h.temperatureC ?? -Infinity), -Infinity);
  if (low != null && Number.isFinite(todayHigh) && low <= 0 && todayHigh >= MILD_HIGH_C) {
    sentences.push(`${low <= -2 ? "A freeze" : "Frost"} tonight, low ${f.temperature(low)}.`);
  }

  // TodayHeadline.change.
  const todayHighC = daily.find((d) => d.date === today)?.highC;
  const tomorrowHighC = daily.find((d) => d.date === addDays(today, 1))?.highC;
  if (todayHighC != null && tomorrowHighC != null) {
    const diff = tomorrowHighC - todayHighC;
    if (diff <= -BIG_CHANGE_C) sentences.push(`Much colder tomorrow, high ${f.temperature(tomorrowHighC)}.`);
    else if (diff >= BIG_CHANGE_C) sentences.push(`Much warmer tomorrow, high ${f.temperature(tomorrowHighC)}.`);
  }

  return sentences.slice(0, maxSentences);
}

/**
 * The hero's "Wear:" line, ported from the mobile core/.../outlook/WhatToWear.advise with
 * NORMAL comfort: feels-like temperature over the next hours, plus umbrella/boots, windproof
 * and sunscreen notes. `nowWallMinutes` is the current minutes-since-midnight at the place.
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
  const first = window[0] ? Number(window[0].start.slice(11, 13)) * 60 + Number(window[0].start.slice(14, 16)) : nowWallMinutes;
  const wetIdx = window.findIndex((h) => (h.precipProb ?? 0) >= 50);
  if (wetIdx >= 0) {
    const snowy = window.reduce((s, h) => s + (h.snowCm ?? 0), 0) * 10 >= 10; // WhatToWear sums snow in mm; the contract sends cm
    const item = snowy ? "boots" : "umbrella";
    // Periods are hourly: the wet hour's distance from now decides "umbrella" vs "after 3 PM".
    const wetFromNow = first + wetIdx * 60 - nowWallMinutes;
    extras.push(wetFromNow > 60 ? `${item} after ${hourLabel(window[wetIdx].start)}` : item);
  }
  if (window.some((h) => (h.windGustKph ?? 0) >= 50) && low >= -2) extras.push("something windproof");
  if ((uvMax ?? 0) >= 6) extras.push("sunscreen");
  return [base, ...extras.slice(0, 2)].join(" · ");
}
