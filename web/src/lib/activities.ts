// Port of the mobile core/.../outlook/ActivityScorer.kt + BestWindow.kt for the web's default
// set. Each activity starts at 100 and loses points for what matters to it, exactly like the
// Kotlin's shared rules (heat/chill/muggy/wet/thunder/gusts/snow-and-ice) — minus the state the
// web has no source for (mud outlook, snowpack depth, lake-ice balance): skiing and ice fishing
// appear only when /api/history's recent snowfall and the forecast's cold make them
// season-plausible, an approximation of ActivityScorer.season(). Running and gardening are not
// in the mobile enum; they reuse the same shared rules with nearby comfort bands.
// Score bands, rows and tip wording: OutlookSections.kt bandColor/ScoreRing/windowText and
// OutlookText.tip.

import type { DayPeriod, HistoryResponse, HourPeriod, WeatherAlertItem } from "./types";
import type { Formatter } from "./units";
import { cToF, fToC, feelsLikeC, kphToMph, mmToInches } from "./units";
import { addDays, hourLabel, nowWallMs, wallMs } from "./time";
import { alertCategory } from "./api";
import { scoreBand } from "./theme";

export type ActivityId = "hiking" | "biking" | "paddling" | "stargazing" | "running" | "gardening" | "skiing" | "ice_fishing";

export interface ActivityMeta {
  id: ActivityId;
  label: string;
  overnight?: boolean;
}

export const DEFAULT_ACTIVITIES: ActivityMeta[] = [
  { id: "hiking", label: "Hiking" },
  { id: "biking", label: "Biking" },
  { id: "paddling", label: "Paddling" },
  { id: "running", label: "Running" },
  { id: "gardening", label: "Gardening" },
  { id: "stargazing", label: "Stargazing", overnight: true },
  { id: "skiing", label: "Downhill skiing" },
  { id: "ice_fishing", label: "Ice fishing" },
];

export interface ActivityScore {
  activity: ActivityMeta;
  score: number;
  band: { color: string; label: string };
  tips: string[];
  /** "Winter hiking": ActivityScorer's per-day title override. */
  title?: string;
}

/** PeriodStats in miniature; percentages where the Kotlin uses percentages. */
interface PeriodStats {
  tempMinC: number | null;
  tempMaxC: number | null;
  feelsMinC: number | null;
  feelsMaxC: number | null;
  dewpointMaxC: number | null;
  humidityMean: number | null; // 0–100
  skyCoverMean: number | null; // 0–100
  precipChanceMax: number | null;
  precipMm: number;
  snowMm: number;
  iceMm: number;
  windMeanKph: number | null;
  gustMaxKph: number | null;
  thunderChanceMax: number | null;
}

export interface ActivityContext {
  alerts: WeatherAlertItem[];
  /** Measured water temperature from /api/rivers or /api/tides (Context.waterTempC). */
  waterTempC: number | null;
  riverRising: boolean;
  /** /api/history snowfall in the last week, cm — the web's stand-in for confirmed snowpack. */
  recentSnowCm: number;
}

const avg = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const maxOf = (list: (number | null | undefined)[]): number | null => {
  const vals = list.filter((v): v is number => v != null);
  return vals.length ? Math.max(...vals) : null;
};
const minOf = (list: (number | null)[]): number | null => {
  const vals = list.filter((v): v is number => v != null);
  return vals.length ? Math.min(...vals) : null;
};
const midRange = (r: [number, number] | null | undefined): number | null => (r ? ((r[0] + r[1]) / 2) * 100 : null);

/**
 * The hours of a day, split the way Periods.daytime/overnight are (BestWindow works on 07–19
 * and 20:00–05:00, so the scores use the same windows).
 */
export function dayHours(hourly: HourPeriod[], date: string, overnight: boolean): HourPeriod[] {
  const next = addDays(date, 1);
  return hourly.filter((h) => {
    const day = h.start.slice(0, 10);
    const hour = Number(h.start.slice(11, 13));
    if (overnight) return (day === date && hour >= 20) || (day === next && hour < 5);
    return day === date && hour >= 7 && hour < 19;
  });
}

/** Day stats from its hourly rows when they cover the window, else from the daily aggregate (Periods.fromDaily). */
function dayStats(day: DayPeriod, hours: HourPeriod[]): PeriodStats | null {
  if (hours.length >= 4) {
    const feels = hours
      .map((h) => h.feelsLikeC ?? (h.temperatureC != null ? feelsLikeC(h.temperatureC, h.humidity, h.windSpeedKph) : null))
      .filter((t): t is number => t != null);
    const humidity = hours.map((h) => h.humidity);
    const sky = hours.map((h) => h.skyCover);
    return {
      tempMinC: minOf(hours.map((h) => h.temperatureC)),
      tempMaxC: maxOf(hours.map((h) => h.temperatureC)),
      feelsMinC: feels.length ? Math.min(...feels) : null,
      feelsMaxC: feels.length ? Math.max(...feels) : null,
      dewpointMaxC: maxOf(hours.map((h) => h.dewpointC)),
      humidityMean: humidity.some((h) => h != null) ? avg(humidity.filter((h): h is number => h != null)) * 100 : null,
      skyCoverMean: sky.some((s) => s != null) ? avg(sky.filter((s): s is number => s != null)) * 100 : null,
      precipChanceMax: maxOf(hours.map((h) => h.precipProb)),
      precipMm: hours.reduce((s, h) => s + (h.precipMm ?? 0), 0),
      snowMm: hours.reduce((s, h) => s + (h.snowCm ?? 0), 0) * 10,
      iceMm: hours.reduce((s, h) => s + (h.iceMm ?? 0), 0),
      windMeanKph: hours.some((h) => h.windSpeedKph != null) ? avg(hours.map((h) => h.windSpeedKph ?? 0)) : null,
      gustMaxKph: maxOf(hours.map((h) => h.windGustKph)),
      thunderChanceMax: maxOf(hours.map((h) => h.thunderProb)),
    };
  }
  if (day.highC == null && day.lowC == null && day.pop == null) return null;
  const half = day.day ?? day.night;
  const gust = maxOf([day.maxGustKph, day.day?.windGustKph, day.night?.windGustKph]);
  return {
    tempMinC: day.lowC,
    tempMaxC: day.highC,
    feelsMinC: day.lowC != null ? feelsLikeC(day.lowC, day.humidityRange?.[0] ?? null, day.night?.windSpeedKph ?? null) : null,
    feelsMaxC: day.highC != null ? feelsLikeC(day.highC, day.humidityRange?.[0] ?? null, half?.windSpeedKph ?? null) : null,
    dewpointMaxC: null,
    humidityMean: midRange(day.humidityRange),
    skyCoverMean: midRange(day.cloudRange),
    precipChanceMax: day.pop,
    precipMm: day.precipMm ?? 0,
    snowMm: (day.snowCm ?? 0) * 10,
    iceMm: day.iceMm ?? 0,
    windMeanKph: half?.windSpeedKph ?? null,
    gustMaxKph: gust,
    thunderChanceMax: day.thunderProb,
  };
}

/** ActivityScorer.season()/available(), approximated as described in the header. */
function seasonOf(day: DayPeriod, ctx: ActivityContext): { wintry: boolean; snowSeason: boolean; iceWinter: boolean } {
  const month = Number(day.date.slice(5, 7));
  const highF = day.highC != null ? cToF(day.highC) : 50;
  // ActivityScorer needs a confirmed pack ≥ 1 in Nov–Apr; recent observed snowfall is the web's proxy.
  const snowSeason = ctx.recentSnowCm >= 2 && (month >= 11 || month <= 4) && highF <= 34;
  const iceWinter = month === 12 || month <= 3;
  return { wintry: snowSeason || ((month === 12 || month <= 3) && highF <= 36), snowSeason, iceWinter };
}

const isAvailable = (id: ActivityId, s: { snowSeason: boolean; iceWinter: boolean }): boolean => {
  if (id === "skiing") return s.snowSeason;
  if (id === "ice_fishing") return s.iceWinter && s.snowSeason; // no lake-ice model on the web: the snowpack stands in
  return true;
};

type TipKind =
  | "ideal" | "warning" | "hot" | "cold" | "very_cold" | "humid" | "rain" | "snow" | "ice" | "thunder" | "windy"
  | "cloudy" | "layers" | "hydrate" | "sunscreen" | "early_start" | "rough_water" | "cold_water" | "river_rising"
  | "bright_moon" | "dark_skies" | "moonlit" | "condensation" | "frost" | "powder" | "icy_surfaces"
  | "hand_warmers" | "spring_snow" | "lift_holds" | "short_daylight" | "ticks" | "blaze_orange";

/** OutlookText.tip wording, verbatim, for the kinds this port emits. */
function tipText(kind: TipKind, value: number | null, f: Formatter): string {
  const temp = () => f.temperatureWithUnit(value);
  const pct = () => `${value != null ? Math.round(value) : "--"}%`;
  switch (kind) {
    case "ideal": return "Close to ideal conditions";
    case "warning": return "A weather warning is in effect: postpone if you can";
    case "hot": return `Hot: feels like ${temp()}`;
    case "cold": return `Cold: feels like ${temp()}`;
    case "very_cold": return `Bitter cold: feels like ${temp()}. Frostbite risk on exposed skin`;
    case "humid": return `Muggy: dew point ${temp()}`;
    case "rain": return `${pct()} chance of rain`;
    case "snow": return value != null && value > 0 ? `Snow: about ${f.snow(value / 10)}` : "Snow on the ground";
    case "ice": return "Freezing rain: icy surfaces";
    case "thunder": return `${pct()} chance of thunderstorms`;
    case "windy": return `Gusts to ${f.windSpeed(value)}`;
    case "cloudy": return value != null ? `Cloud cover around ${pct()}` : "Mostly cloudy: limited views";
    case "layers": return "Dress in layers: hat, gloves and an insulating jacket";
    case "hydrate": return "Carry extra water and take breaks in the shade";
    case "sunscreen": return "Strong sun: sunscreen and a hat";
    case "early_start": return "Start early and be off exposed ridges and summits by early afternoon";
    case "rough_water": return `Choppy water: wind around ${f.windSpeed(value)}`;
    case "cold_water": return value != null
      ? `Water about ${f.temperature(value)}: wear your PFD and dress for immersion, not the air temperature`
      : "Cold water: wear your PFD and dress for immersion, not the air temperature";
    case "river_rising": return "The nearest river gauge is rising fast: expect stronger current and debris";
    case "bright_moon": return `Bright moon (${pct()} lit) washes out faint stars`;
    case "dark_skies": return "Dark, moonless skies: great for the Milky Way";
    case "moonlit": return `Moon ${pct()} lit: fine for bright objects and planets`;
    case "condensation": return "Damp, calm air: expect heavy dew and tent condensation, so ventilate";
    case "frost": return "Frost likely by morning";
    case "powder": return `Powder day: about ${f.snow((value ?? 0) / 10)} of new snow`;
    case "icy_surfaces": return "Freezing rain or refreeze: firm, icy surfaces. Sharp edges and traction help";
    case "hand_warmers": return "Pack hand and toe warmers and cover exposed skin";
    case "spring_snow": return "Warm temperatures: soft, heavy snow by afternoon";
    case "lift_holds": return `Gusts to ${f.windSpeed(value)}: upper lifts may go on wind hold`;
    case "short_daylight": return `Only ${(value ?? 0).toFixed(1)} h of daylight: start early and carry a headlamp`;
    case "ticks": return "Ticks are active: treat clothing, and check yourself afterwards";
    case "blaze_orange": return "Hunting season: wear blaze orange";
  }
}

/** Scorecard in ActivityScorer: penalty, weight-ordered problems, advice, then finish(). */
class Scorecard {
  penalty = 0;
  private problems: { kind: TipKind; value: number | null; weight: number }[] = [];
  private advice: { kind: TipKind; value: number | null }[] = [];

  constructor(private f: Formatter) {}

  lose(points: number, tip?: { kind: TipKind; value: number | null }) {
    if (points <= 0) return;
    this.penalty += points;
    if (tip) this.problems.push({ ...tip, weight: points });
  }

  advise(kind: TipKind, value: number | null = null) {
    if (!this.advice.some((a) => a.kind === kind)) this.advice.push({ kind, value });
  }

  finish(warned: boolean): { score: number; tips: string[] } {
    let score = Math.max(0, Math.min(100, Math.round(100 - this.penalty)));
    const tips: TipKind[] = [];
    const values = new Map<TipKind, number | null>();
    const push = (kind: TipKind, value: number | null) => {
      if (tips.includes(kind)) return;
      tips.push(kind);
      values.set(kind, value);
    };
    if (warned) {
      score = Math.min(score, 10);
      push("warning", null);
    }
    [...this.problems].filter((p) => p.weight >= 4).sort((a, b) => b.weight - a.weight).forEach((p) => push(p.kind, p.value));
    this.advice.forEach((a) => push(a.kind, a.value));
    if (score >= 85 && this.problems.every((p) => p.weight < 4) && !warned) tips.unshift("ideal");
    return { score, tips: tips.slice(0, 6).map((k) => tipText(k, values.get(k) ?? null, this.f)) };
  }
}

// --- Shared rules, at the Kotlin's weights ---

const heat = (c: Scorecard, hotF: number | null, comfortableTo: number, perDegree: number) => {
  if (hotF == null || hotF <= comfortableTo) return;
  // tipText formats values as Celsius (it converts per the unit setting), so hand it back Celsius.
  c.lose((hotF - comfortableTo) * perDegree, { kind: "hot", value: fToC(hotF) });
  if (hotF >= 80) c.advise("hydrate");
};

const chill = (c: Scorecard, coldF: number | null, comfortableFrom: number, perDegree: number) => {
  if (coldF == null) return;
  if (coldF < comfortableFrom) {
    const extra = coldF < 10 ? (10 - coldF) * 1.5 : 0;
    c.lose((comfortableFrom - coldF) * perDegree + extra, { kind: coldF < 10 ? "very_cold" : "cold", value: fToC(coldF) });
  }
  if (coldF < 45) c.advise("layers", comfortableFrom <= 35 ? comfortableFrom : null);
};

const muggy = (c: Scorecard, p: PeriodStats) => {
  const dewF = p.dewpointMaxC != null ? cToF(p.dewpointMaxC) : null;
  if (dewF != null && dewF > 62) c.lose((dewF - 62) * 2.0, { kind: "humid", value: p.dewpointMaxC });
};

/** wet(): chance plus liquid depth; a snowy run is judged by snowAndIce instead (Kotlin's `snowy`). */
const wet = (c: Scorecard, p: PeriodStats, chanceWeight: number, amountWeight: number) => {
  const chance = p.precipChanceMax ?? 0;
  const rainIn = mmToInches(p.precipMm);
  const points = chance * chanceWeight + Math.min(30, rainIn * amountWeight);
  const snowy = p.snowMm >= 5 && p.snowMm >= p.precipMm;
  c.lose(points, chance >= 30 && !snowy ? { kind: "rain", value: chance } : undefined);
};

const thunder = (c: Scorecard, p: PeriodStats, weight: number, earlyStart: boolean) => {
  const t = p.thunderChanceMax;
  if (t == null || t < 10) return;
  c.lose(t * weight, { kind: "thunder", value: t });
  if (earlyStart && t >= 20) c.advise("early_start");
};

const snowAndIce = (c: Scorecard, p: PeriodStats) => {
  const snowIn = mmToInches(p.snowMm);
  if (snowIn >= 0.5) c.lose(10 + snowIn * 4, { kind: "snow", value: p.snowMm });
  if (p.iceMm > 0.2) c.lose(35.0, { kind: "ice", value: p.iceMm });
};

const feelsLowF = (p: PeriodStats) => { const v = p.feelsMinC ?? p.tempMinC; return v != null ? cToF(v) : null; };
const feelsHighF = (p: PeriodStats) => { const v = p.feelsMaxC ?? p.tempMaxC; return v != null ? cToF(v) : null; };
const gustMph = (p: PeriodStats) => (p.gustMaxKph != null ? kphToMph(p.gustMaxKph) : null);

/** ActivityScorer.daylight(): short days are worth a note; the web has sunrise/sunset on daily rows. */
function daylightNotes(c: Scorecard, day: DayPeriod) {
  if (!day.sunrise || !day.sunset) return;
  const rise = Number(day.sunrise.slice(11, 13)) + Number(day.sunrise.slice(14, 16)) / 60;
  const set = Number(day.sunset.slice(11, 13)) + Number(day.sunset.slice(14, 16)) / 60;
  if (set - rise > 0 && set - rise < 10.5) c.advise("short_daylight", set - rise);
}

/** ActivityScorer.seasonal(), the calendar-only parts (the black-fly branch needs the app's lat norm; skipped). */
function seasonalNotes(c: Scorecard, date: string, warmestF: number | null, bugs: boolean) {
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const md = month * 100 + day;
  if (md >= 1020 && md <= 1215) c.advise("blaze_orange");
  if (bugs && (warmestF ?? 0) >= 45 && month >= 4 && month <= 11) c.advise("ticks");
}

/** ActivityScorer.moonIllumination (accurate to a few percent). */
export function moonIllumination(atMs: number): number {
  const days = (atMs - Date.parse("2000-01-06T18:14:00Z")) / 86_400_000;
  const phase = (((days / 29.530588853) % 1) + 1) % 1;
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
}

// --- Activities ---

function hiking(c: Scorecard, p: PeriodStats, date: string) {
  heat(c, feelsHighF(p), 78, 2.5);
  chill(c, feelsLowF(p), 35, 1.2);
  muggy(c, p);
  wet(c, p, 0.35, 30);
  thunder(c, p, 0.6, true);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 25) * 1.2, { kind: "windy", value: p.gustMaxKph });
  snowAndIce(c, p);
  if ((p.skyCoverMean ?? 0) >= 85 && (p.precipChanceMax ?? 0) < 40) c.lose(5.0, { kind: "cloudy", value: p.skyCoverMean });
  const month = Number(date.slice(5, 7));
  if ((p.skyCoverMean ?? 100) < 40 && month >= 5 && month <= 8) c.advise("sunscreen");
  if (p.iceMm > 0) c.advise("hand_warmers");
  seasonalNotes(c, date, p.tempMaxC != null ? cToF(p.tempMaxC) : null, true);
}

function biking(c: Scorecard, p: PeriodStats, date: string) {
  heat(c, feelsHighF(p), 80, 2.5);
  chill(c, feelsLowF(p), 40, 1.3);
  muggy(c, p);
  wet(c, p, 0.4, 30);
  thunder(c, p, 0.6, true);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 30) * 1.0, { kind: "windy", value: p.gustMaxKph });
  snowAndIce(c, p);
  seasonalNotes(c, date, p.tempMaxC != null ? cToF(p.tempMaxC) : null, true);
}

/** Running: not in the mobile enum — hiking/biking's weather rules at runner comfort (65–78 °F). */
function running(c: Scorecard, p: PeriodStats, date: string) {
  heat(c, feelsHighF(p), 65, 2.5);
  chill(c, feelsLowF(p), 45, 1.2);
  muggy(c, p);
  wet(c, p, 0.5, 30);
  thunder(c, p, 0.8, true);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 25) * 1.0, { kind: "windy", value: p.gustMaxKph });
  snowAndIce(c, p);
  seasonalNotes(c, date, p.tempMaxC != null ? cToF(p.tempMaxC) : null, true);
}

/** Gardening: not in the mobile enum — workable-air rules keyed to the same 34 °F frost point Garden.kt's frostNights use. */
function gardening(c: Scorecard, p: PeriodStats, date: string) {
  heat(c, feelsHighF(p), 85, 2.5);
  const lowF = feelsLowF(p);
  if (lowF != null) {
    if (lowF <= 32) c.lose(40, { kind: "very_cold", value: p.feelsMinC ?? p.tempMinC });
    else if (lowF <= 34) c.lose(20, { kind: "frost", value: null });
    else if (lowF < 50) c.lose((50 - lowF) * 0.8, { kind: "cold", value: p.feelsMinC ?? p.tempMinC });
  }
  wet(c, p, 0.5, 25);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 20) * 1.0, { kind: "windy", value: p.gustMaxKph });
  const month = Number(date.slice(5, 7));
  if ((p.skyCoverMean ?? 100) < 40 && month >= 5 && month <= 9) c.advise("sunscreen");
  seasonalNotes(c, date, p.tempMaxC != null ? cToF(p.tempMaxC) : null, true);
}

/** paddling(): wind is the headline, then measured water temperature from the gauge when we have one. */
function paddling(c: Scorecard, p: PeriodStats, date: string, ctx: ActivityContext) {
  const wind = p.windMeanKph != null ? kphToMph(p.windMeanKph) : null;
  const gust = gustMph(p);
  const rough = (wind ?? 0) >= 12 || (gust ?? 0) >= 22;
  if (wind != null) c.lose((wind - 8) * 3.5, rough ? { kind: "rough_water", value: p.windMeanKph } : undefined);
  if (gust != null) c.lose((gust - 18) * 1.5, { kind: "windy", value: p.gustMaxKph });
  thunder(c, p, 1.0, false);
  wet(c, p, 0.3, 25);
  heat(c, feelsHighF(p), 88, 2.0);
  const cool = feelsLowF(p);
  if (cool != null && cool < 55) c.lose((55 - cool) * 1.2, { kind: "cold", value: p.feelsMinC ?? p.tempMinC });
  if (ctx.waterTempC != null) {
    if (cToF(ctx.waterTempC) < 60) c.lose((60 - cToF(ctx.waterTempC)) * 0.6, { kind: "cold_water", value: ctx.waterTempC });
  } else {
    const month = Number(date.slice(5, 7));
    if (!(month >= 7 && month <= 9) || (p.tempMaxC != null ? cToF(p.tempMaxC) : 70) < 60) c.lose(5.0, { kind: "cold_water", value: null });
  }
  if (ctx.riverRising) c.lose(15.0, { kind: "river_rising", value: null });
  snowAndIce(c, p);
}

/** stargazing(): sky first, then moon, dew and the cold, per the Kotlin. */
function stargazing(c: Scorecard, p: PeriodStats, day: DayPeriod) {
  const sky = p.skyCoverMean ?? Math.min((p.precipChanceMax ?? 30) + 20, 100);
  c.lose(sky * 0.8, sky >= 30 ? { kind: "cloudy", value: sky } : undefined);
  c.lose((p.precipChanceMax ?? 0) * 0.3);
  const midnight = day.sunset ? wallMs(day.sunset) + 3 * 3_600_000 : Date.now();
  const moon = moonIllumination(midnight);
  c.lose(moon * 25, moon > 0.6 ? { kind: "bright_moon", value: moon * 100 } : undefined);
  if (moon < 0.25 && sky < 30) c.advise("dark_skies", moon * 100);
  if (moon >= 0.25 && moon <= 0.6) c.advise("moonlit", moon * 100);
  if ((p.humidityMean ?? 0) >= 90) c.lose(5.0, { kind: "condensation", value: null });
  const low = feelsLowF(p);
  if (low != null) {
    c.lose(Math.max(0, (25 - low) * 0.8), low < 25 ? { kind: "cold", value: p.feelsMinC ?? p.tempMinC } : undefined);
    if (low < 45) c.advise("layers", p.feelsMinC ?? p.tempMinC);
  }
}

/** skiing(): the downhill branch, powder bonus included, without the snow-depth report lines. */
function skiing(c: Scorecard, p: PeriodStats, day: DayPeriod) {
  const cold = feelsLowF(p);
  if (cold != null && cold < 5) {
    c.lose((5 - cold) * 1.5, { kind: cold < -15 ? "very_cold" : "cold", value: p.feelsMinC ?? p.tempMinC });
    c.advise("hand_warmers");
  }
  const warm = p.tempMaxC != null ? cToF(p.tempMaxC) : null;
  if (warm != null && warm > 40) c.lose((warm - 40) * 1.5, { kind: "spring_snow", value: null });
  const rainy = (p.precipChanceMax ?? 0) >= 40 && (warm ?? 30) > 34 && p.snowMm < p.precipMm;
  if (rainy) c.lose(35.0, { kind: "rain", value: p.precipChanceMax });
  if (p.iceMm > 0.2) c.lose(30.0, { kind: "icy_surfaces", value: null });
  thunder(c, p, 0.8, false);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 30) * 1.5, gust >= 35 ? { kind: "lift_holds", value: p.gustMaxKph } : undefined);
  if ((day.snowCm ?? 0) * 10 >= 75) {
    c.penalty -= 10; // powder day
    c.advise("powder", day.snowCm! * 10);
  }
}

function iceFishing(c: Scorecard, p: PeriodStats) {
  chill(c, feelsLowF(p), 15, 1.3);
  const gust = gustMph(p);
  if (gust != null) c.lose((gust - 20) * 1.5, { kind: "windy", value: p.gustMaxKph });
  const warm = p.tempMaxC != null ? cToF(p.tempMaxC) : null;
  if (warm != null && warm > 38) c.lose((warm - 38) * 3.0);
  wet(c, p, 0.2, 20);
  c.advise("hand_warmers");
}

/** ActivityScorer.overlaps: a WARNING covering the day's judgment window. */
function warningOver(alerts: WeatherAlertItem[], date: string, overnight: boolean): boolean {
  const from = Date.parse(`${date}T${overnight ? "20" : "07"}:00:00`);
  const to = overnight ? Date.parse(`${addDays(date, 1)}T05:00:00`) : Date.parse(`${date}T19:00:00`);
  return alerts.some((a) => {
    if (alertCategory(a) !== "warning") return false;
    const start = a.onset ?? a.effective ?? a.sent;
    const end = a.ends ?? a.expires;
    const s = start ? Date.parse(start) : Number.NEGATIVE_INFINITY;
    const e = end ? Date.parse(end) : Number.POSITIVE_INFINITY;
    return e > from && s < to;
  });
}

export interface DayActivityScores {
  date: string;
  scores: ActivityScore[];
}

/**
 * Score the days the forecast covers (hourly drives near days; later days use daily
 * aggregates, like Periods.fromDaily). Newest UI logic (day chips, ring rows) is in
 * components/cards/ActivitiesCard.tsx.
 */
export function scoreActivities(
  daily: DayPeriod[],
  hourly: HourPeriod[],
  ctx: ActivityContext,
  f: Formatter,
  timeZone: string | null | undefined = null,
  maxDays = 7,
): DayActivityScores[] {
  const nowWall = nowWallMs(timeZone);
  const out: DayActivityScores[] = [];
  for (const day of daily.slice(0, maxDays)) {
    if (wallMs(`${day.date}T23:00`) < nowWall) continue; // fully past days never arrive from the API, guarded anyway
    const s = seasonOf(day, ctx);
    const rows: ActivityScore[] = [];
    for (const activity of DEFAULT_ACTIVITIES) {
      if (!isAvailable(activity.id, s)) continue;
      const stats = dayStats(day, dayHours(hourly, day.date, !!activity.overnight)) ?? dayStats(day, []);
      if (!stats) continue;
      const c = new Scorecard(f);
      switch (activity.id) {
        case "hiking": hiking(c, stats, day.date); daylightNotes(c, day); break;
        case "biking": biking(c, stats, day.date); daylightNotes(c, day); break;
        case "running": running(c, stats, day.date); daylightNotes(c, day); break;
        case "gardening": gardening(c, stats, day.date); break;
        case "paddling": paddling(c, stats, day.date, ctx); break;
        case "stargazing": stargazing(c, stats, day); break;
        case "skiing": skiing(c, stats, day); break;
        case "ice_fishing": iceFishing(c, stats); break;
      }
      const warned = warningOver(ctx.alerts, day.date, !!activity.overnight);
      const { score, tips } = c.finish(warned);
      rows.push({ activity, score, band: scoreBand(score), tips, title: activity.id === "hiking" && s.wintry ? "Winter hiking" : undefined });
    }
    if (rows.length > 0) out.push({ date: day.date, scores: rows.sort((a, b) => b.score - a.score) });
  }
  return out;
}

// --- Best window (BestWindow.kt) ---

export interface BestWindowResult {
  startIso: string;
  endIso: string;
  tempC: number | null;
  chance: number;
  cloudPercent: number | null;
}

const IDEAL_C: Partial<Record<ActivityId, number>> = {
  hiking: 15, running: 12, biking: 16, paddling: 22, gardening: 18, skiing: -4, ice_fishing: -8,
};

const windowLength = (id: ActivityId): number => (id === "stargazing" ? 2 : id === "skiing" || id === "ice_fishing" ? 4 : 3);

/** BestWindow.find: the least-penalized consecutive run inside the day's hours, future hours only. */
export function bestWindow(id: ActivityId, hourly: HourPeriod[], date: string, timeZone: string | null | undefined): BestWindowResult | null {
  const nowWall = nowWallMs(timeZone);
  const next = addDays(date, 1);
  const hours = hourly
    .filter((h) => {
      const day = h.start.slice(0, 10);
      const hour = Number(h.start.slice(11, 13));
      // Kotlin: hours that have not started before now.
      if (wallMs(h.start) + 3_600_000 <= nowWall) return false;
      return id === "stargazing"
        ? (day === date && hour >= 20) || (day === next && hour < 5)
        : day === date && h.isDay && hour >= 7 && hour < 19;
    })
    .sort((a, b) => a.start.localeCompare(b.start));
  const n = windowLength(id);
  if (hours.length < n) return null;
  let bestRun: HourPeriod[] | null = null;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let i = 0; i + n <= hours.length; i++) {
    const run = hours.slice(i, i + n);
    const contiguous = run.every((h, k) => k === 0 || wallMs(h.start) - wallMs(run[k - 1].start) === 3_600_000);
    if (!contiguous) continue;
    const penalty = run.reduce((s, h) => s + hourPenalty(id, h), 0);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestRun = run;
    }
  }
  if (!bestRun) return null;
  const temps = bestRun.map((h) => h.temperatureC).filter((t): t is number => t != null);
  const skies = bestRun.map((h) => h.skyCover).filter((t): t is number => t != null);
  const endMs = wallMs(bestRun[bestRun.length - 1].start) + 3_600_000;
  const end = new Date(endMs);
  const pad = (x: number) => String(x).padStart(2, "0");
  return {
    startIso: bestRun[0].start,
    endIso: `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}T${pad(end.getHours())}:00`,
    tempC: temps.length ? avg(temps) : null,
    chance: Math.max(...bestRun.map((h) => h.precipProb ?? 0)),
    cloudPercent: skies.length ? Math.round(avg(skies) * 100) : null,
  };
}

/** BestWindow.penalty, on the web's units (skyCover fraction → percent). */
function hourPenalty(id: ActivityId, h: HourPeriod): number {
  if (id === "stargazing") return (h.skyCover != null ? h.skyCover * 100 : 50) + (h.precipProb ?? 0);
  let p = 0;
  const chance = h.precipProb ?? 0;
  if (chance >= 20) p += chance;
  p += (h.thunderProb ?? 0) * 2.0;
  const temp = h.feelsLikeC ?? h.temperatureC;
  const ideal = IDEAL_C[id];
  if (ideal != null && temp != null) p += Math.abs(temp - ideal) * 2;
  const gust = h.windGustKph ?? h.windSpeedKph ?? 0;
  const limit = id === "paddling" ? 25 : 40;
  if (gust > limit) p += (gust - limit) * 1.5;
  return p;
}

/** OutlookSections.kt windowText: "Best 1 PM–4 PM · dry, 59°" / "Clearest 10 PM–1 AM · 5% cloud". */
export function windowText(w: BestWindowResult, id: ActivityId, f: Formatter): string {
  const span = `${hourLabel(w.startIso)}–${hourLabel(w.endIso)}`;
  if (id === "stargazing") return `Clearest ${span}${w.cloudPercent != null ? ` · ${w.cloudPercent}% cloud` : ""}`;
  const wetLine = w.chance >= 30 ? `${w.chance}% chance of rain` : "dry";
  return `Best ${span} · ${wetLine}${w.tempC != null ? `, ${f.temperature(w.tempC)}` : ""}`;
}

/** ActivityScorer.Context bits derived from the other endpoints. */
export function activityContext(history: HistoryResponse | null, waterTempC: number | null, riverRising: boolean, alerts: WeatherAlertItem[]): ActivityContext {
  const recentSnowCm = (history?.days ?? []).slice(-7).reduce((s, d) => s + (d.snowCm ?? 0), 0);
  return { alerts, waterTempC, riverRising, recentSnowCm };
}
