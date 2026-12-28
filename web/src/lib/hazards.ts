// Hazard trackers ported from the mobile core: the power-outage estimator (outage/
// OutageEstimator.kt), frozen-pipe and morning-ice models (outlook/HomeHazards.kt), and their
// preparation wording (outlook/OutlookText.kt, verbatim). Numbers, thresholds, ramps and levels
// follow the Kotlin exactly; every deliberate gap is marked with a WHY comment.
//
// Units: everything in, everything kept, is metric (°C, km/h, mm). Because the contract sends
// snow depth in cm while the mobile model carries mm, snow values in the ported factors are
// CM and formatting goes through Formatter.snow (which takes cm) — the mobile's own
// UnitFormatter.snow took the same physical amount, just labeled mm.

import type { DayPeriod, HistoryResponse, HourPeriod, WeatherAlertItem } from "./types";
import type { Formatter } from "./units";
import { cToF, kphToMph, mmToInches } from "./units";
import { addDays, wallToEpoch } from "./time";

// ---------- levels & colors ----------

export type OutageLevel = "LOW" | "ELEVATED" | "HIGH" | "VERY_HIGH";

/** Models.kt OutageLevel labels. */
export const OUTAGE_LABELS: Record<OutageLevel, string> = {
  LOW: "Low", ELEVATED: "Elevated", HIGH: "High", VERY_HIGH: "Very high",
};

/** ForecastSections.kt outageColor — the app's four hazard colors. */
export const OUTAGE_COLORS: Record<OutageLevel, string> = {
  LOW: "#4CAF7A", ELEVATED: "#E0A800", HIGH: "#EF6C00", VERY_HIGH: "#D32F2F",
};

export const levelRank: Record<OutageLevel, number> = { LOW: 0, ELEVATED: 1, HIGH: 2, VERY_HIGH: 3 };
const maxLevel = (a: OutageLevel, b: OutageLevel): OutageLevel => (levelRank[a] >= levelRank[b] ? a : b);
const bumpLevel = (l: OutageLevel): OutageLevel =>
  (Object.keys(OUTAGE_LABELS) as OutageLevel[])[Math.min(levelRank[l] + 1, 3)];

// ---------- outage model ----------

export type OutageFactorKind =
  | "gusts" | "sustained_wind" | "leaves_on" | "leaves_off" | "frozen_ground" | "soft_ground"
  | "saturated_ground" | "ice" | "wet_snow" | "snow" | "thunder" | "heat" | "alert";

export interface OutageFactor {
  kind: OutageFactorKind;
  /** Metric input as the mobile carries it (km/h, mm; snow in cm here — see the header note). */
  value: number | null;
  detail: string | null;
}

export interface OutageRisk {
  level: OutageLevel;
  score: number;
  factors: OutageFactor[]; // sorted by score desc, deduped like the Kotlin's `ordered`
  leafCover: number;
  /** Models.kt OutageRisk.hasRisk: explanatory factors (leaves/ground notes) don't count. */
  hasRisk: boolean;
}

const EXPLANATORY: OutageFactorKind[] = ["leaves_on", "leaves_off", "frozen_ground", "soft_ground"];

/** OutageEstimator.foliage — the calendar leaf-cover fallback (southern New England). */
export function foliageCover(date: string): number {
  const md = Number(date.slice(5, 7)) * 100 + Number(date.slice(8, 10)); // MMDD, compares like MonthDay
  if (md >= 601 && md <= 1020) return 1.0;
  if (md >= 515 && md < 601) return 0.7;
  if (md > 1020 && md <= 1110) return 0.6; // late foliage, oaks hold leaves
  if (md >= 501 && md < 515) return 0.3;
  return 0.0;
}

/** OutageEstimator.ramp — piecewise-linear; below the first point is 0, above the last the last. */
function ramp(x: number, points: [number, number][]): number {
  if (x < points[0][0]) return 0;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

/** OutageEstimator.ALERT_FLOORS — first event-name match wins (contains, case-insensitive). */
const ALERT_FLOORS: [string, number][] = [
  ["Hurricane Warning", 85], ["Ice Storm Warning", 75], ["Extreme Wind Warning", 90],
  ["Tropical Storm Warning", 60], ["High Wind Warning", 60], ["Blizzard Warning", 60],
  ["Tornado Warning", 60], ["Severe Thunderstorm Warning", 50], ["Winter Storm Warning", 40],
  ["Hurricane Watch", 45], ["High Wind Watch", 35], ["Tropical Storm Watch", 35],
  ["Severe Thunderstorm Watch", 30], ["Freezing Rain Advisory", 25], ["Wind Advisory", 25],
  ["Winter Storm Watch", 20],
];

/**
 * OutageEstimator.estimate, for one forecast day.
 *
 * WHY (deviation): the mobile passes an OutageContext with the mud model's ground state
 * (frozen / thawing). The web never ported MudEstimator, so the context is empty — exactly the
 * behavior the Kotlin itself has without one: frozenGround/softGround stay false and the two
 * explanatory ground factors never appear. Wind, ice, snow, thunder, heat and alert floors all
 * score as the mobile does; the leaf cover uses the Kotlin's own calendar fallback (the web
 * FoliageCard's estimate needs site trees the outage model shouldn't depend on).
 *
 * sustained wind: docs added daily `windMaxKph` for this estimator; servers predating the
 * extension omit it, so fall back to the stronger of the day/night halves (WHY: closest the
 * pre-extension contract has to the grid windMax; gusts still drive the main score).
 */
export function estimateOutage(day: DayPeriod, alerts: WeatherAlertItem[], zone: string | null): OutageRisk {
  const factors: { factor: OutageFactor; score: number }[] = [];
  const leaves = Math.min(Math.max(foliageCover(day.date), 0), 1);

  // Wind. Gusts are what break limbs; sustained wind is a lesser signal. (mph, like the Kotlin.)
  const gustMph = day.maxGustKph != null ? kphToMph(day.maxGustKph) : null;
  if (gustMph != null) {
    const effective = gustMph + 8.0 * leaves; // leaf-on sail effect
    const score = ramp(effective, [[30, 0], [40, 25], [50, 55], [60, 80], [70, 100]]);
    if (score > 0) factors.push({ factor: { kind: "gusts", value: day.maxGustKph, detail: null }, score });
  }
  const halfWind = Math.max(day.day?.windSpeedKph ?? 0, day.night?.windSpeedKph ?? 0);
  const windMaxKph = day.windMaxKph ?? (halfWind > 0 ? halfWind : null);
  const windMph = windMaxKph != null ? kphToMph(windMaxKph) : null;
  if (windMph != null && windMph >= 25) {
    factors.push({ factor: { kind: "sustained_wind", value: windMaxKph, detail: null }, score: ramp(windMph, [[25, 10], [35, 35], [45, 60]]) });
  }
  if (leaves >= 0.5 && (gustMph ?? 0) >= 30) {
    factors.push({ factor: { kind: "leaves_on", value: null, detail: null }, score: 0 }); // explains the boost above
  } else if (leaves < 0.2 && (gustMph ?? 0) >= 40) {
    factors.push({ factor: { kind: "leaves_off", value: null, detail: null }, score: 0 }); // explains why the same gusts score lower
  }

  // Saturated ground + wind; frozen ground resists (mud context unavailable here — see above).
  const rainIn = day.precipMm != null ? mmToInches(day.precipMm) : 0;
  if (rainIn >= 1.0 && (gustMph ?? 0) >= 30) {
    const score = ramp(rainIn, [[1, 15], [2, 30], [3, 40]]) * 1.0; // frozenGround factor never fires without the mud model
    factors.push({ factor: { kind: "saturated_ground", value: day.precipMm, detail: null }, score });
  }

  // Ice accretion (Sperry-Piltz-style ramps).
  const iceIn = day.iceMm != null ? mmToInches(day.iceMm) : 0;
  if (iceIn >= 0.02) {
    let score = ramp(iceIn, [[0.02, 5], [0.1, 25], [0.25, 55], [0.5, 85], [0.75, 100]]);
    if ((gustMph ?? 0) >= 25) score += 15;
    factors.push({ factor: { kind: "ice", value: day.iceMm, detail: null }, score });
  }

  // Snow: wet snow near freezing (or a low snow-to-liquid ratio) loads branches; leaves make it worse.
  const snowMm = day.snowCm != null ? day.snowCm * 10 : null; // contract cm → Kotlin mm
  const snowIn = snowMm != null ? mmToInches(snowMm) : 0;
  if (snowIn >= 2.0) {
    const highF = day.highC != null ? cToF(day.highC) : undefined;
    const lowF = day.lowC != null ? cToF(day.lowC) : undefined;
    const nearFreezing = (highF != null && highF >= 30) || (lowF != null && lowF >= 28);
    const ratio = day.precipMm != null && day.precipMm > 0 ? (snowMm ?? 0) / day.precipMm : undefined;
    const wet = nearFreezing || (ratio != null && ratio < 10);
    let score = ramp(snowIn, [[2, 5], [4, 15], [6, 30], [10, 55], [14, 75], [20, 85]]);
    if (!wet) score *= 0.5;
    if (leaves > 0) score *= 1 + 1.2 * leaves; // snow on leafed trees (Oct 2011, Oct 2020)
    if ((gustMph ?? 0) >= 35) score += 10;
    factors.push({
      factor: { kind: wet ? "wet_snow" : "snow", value: day.snowCm, detail: null }, // cm, see header
      score: Math.min(score, 100),
    });
  }

  // Thunderstorms: local but intense downbursts, mostly in leaf-on season.
  const thunder = day.thunderProb ?? 0;
  if (thunder >= 20) {
    factors.push({ factor: { kind: "thunder", value: thunder, detail: null }, score: thunder * (0.25 + 0.2 * leaves) });
  }

  // Heat: high load on the grid and equipment.
  if (day.highC != null && cToF(day.highC) >= 92) {
    factors.push({ factor: { kind: "heat", value: day.highC, detail: null }, score: cToF(day.highC) >= 97 ? 15 : 8 });
  }

  // Active NWS alerts covering this day set a floor. GridData.kt dayWindow: 06:00 to 06:00 local.
  const from = wallToEpoch(`${day.date}T06:00`, zone);
  const to = from + 24 * 3_600_000;
  for (const alert of alerts) {
    const startStr = alert.onset ?? alert.effective ?? alert.sent;
    const endStr = alert.ends ?? alert.expires;
    if (!startStr || !endStr) continue;
    const start = new Date(startStr).getTime();
    const end = new Date(endStr).getTime();
    if (Number.isNaN(start) || Number.isNaN(end) || !(end > from) || !(start < to)) continue;
    const floor = ALERT_FLOORS.find(([name]) => alert.event.toLowerCase().includes(name.toLowerCase()))?.[1];
    if (floor == null) continue;
    factors.push({ factor: { kind: "alert", value: null, detail: alert.event }, score: floor });
  }

  const scores = factors.map((f) => f.score).sort((a, b) => b - a);
  const rest = scores.slice(1).reduce((s, v) => s + v, 0);
  let total = Math.round(Math.min(Math.max((scores[0] ?? 0) + 0.3 * rest, 0), 100)); // the Kotlin rounds before the cap/trim
  // Wind alone (plus explanatory notes) never tops out "very high" on this grid — and since
  // 2026-12-27 neither does wind plus rain: see the two ceilings below, a verbatim port of
  // OutageEstimator.kt's post-trim block (explanatory leaves/ground notes stay outside
  // windKinds, exactly as there.)
  const windKinds: OutageFactorKind[] = ["gusts", "sustained_wind"];
  // Bare trees (the leaves-off season the estimator already models) shed gust damage too: a
  // mild seasonal trim on wind-driven scores, so 40 mph January gusts sit at ELEVATED.
  if (leaves < 0.2 && factors.some((f) => windKinds.includes(f.factor.kind))) {
    total = Math.round(total * 0.85);
  }
  // 2026-12-25 (owner: Barrington sat at HIGH through a Wind Advisory day where power never
  // flickered — "elevated, but not high unless there's a real storm"): through the bare-tree
  // season, wind and rain ARE the weather. HIGH+ needs a physical wire-carrier alongside the
  // wind (ice, snow, thunder, heat), gusts at the damaging line (>= 88 kph ≈ 55 mph — compared
  // in the raw unit, like the Kotlin), or a product the NWS reserves for damaging wind or ice
  // (floor >= 60: High Wind Warning, Blizzard, Ice Storm, …). An Advisory is exactly the
  // "breezy, be aware" product this grid shrugs off. Verbatim port of OutageEstimator.kt.
  const physical: OutageFactorKind[] = ["ice", "wet_snow", "snow", "thunder", "heat"];
  // 2026-12-28 review (OutageEstimator.kt): a carrier has to matter on its own — ELEVATED by
  // itself (>= 20) to unlock HIGH through the bare season, HIGH by itself (>= 45) for red. A 20%
  // thunder chance (score 5) or two inches of dry snow (2.5) no longer unlocks either gate.
  const physicalAtLeast = (min: number) => factors.some((f) => physical.includes(f.factor.kind) && f.score >= min);
  const hasPhysical = physicalAtLeast(PHYSICAL_HIGH_MIN);
  const warningWind = factors.some((f) => f.factor.kind === "alert" && f.score >= 60);
  if (leaves < 0.2 && !hasPhysical && !warningWind && (day.maxGustKph ?? 0) < 88 && total >= 45) total = 44;
  // 2026-12-27 (owner, second call): VERY_HIGH is reserved for a physical wire-carrier (ice,
  // snow, thunder, heat) or a product the NWS only issues for major events (floor >= 70: Ice
  // Storm Warning, Extreme Wind Warning, Hurricane Warning). A bare 56 mph nor'easter, however
  // loud, stops at HIGH. Port of OutageEstimator.kt's majorAlert ceiling.
  const majorAlert = factors.some((f) => f.factor.kind === "alert" && f.score >= 70);
  if (!physicalAtLeast(PHYSICAL_RED_MIN) && !majorAlert && total >= 70) total = 69;
  const level: OutageLevel = total >= 70 ? "VERY_HIGH" : total >= 45 ? "HIGH" : total >= 20 ? "ELEVATED" : "LOW";
  const seen = new Set<string>();
  const ordered: OutageFactor[] = [];
  for (const f of [...factors].sort((a, b) => b.score - a.score)) {
    const key = `${f.factor.kind}|${f.factor.detail ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(f.factor);
  }
  return { level, score: total, factors: ordered, leafCover: leaves, hasRisk: ordered.some((f) => !EXPLANATORY.includes(f.kind)) };
}

/** OutageEstimator.PHYSICAL_HIGH_MIN: a physical carrier's own score that unlocks HIGH through the bare season. */
export const PHYSICAL_HIGH_MIN = 20;

/** OutageEstimator.PHYSICAL_RED_MIN: a physical carrier's own score that unlocks VERY_HIGH (0.25 in of ice, ~9 in of wet snow). */
export const PHYSICAL_RED_MIN = 45;

/** ForecastSections.kt describe(OutageFactor) — labels verbatim. */
export function describeOutageFactor(f: OutageFactor, fmt: Formatter): string {
  switch (f.kind) {
    case "gusts": return `Gusts to ${fmt.windSpeed(f.value)}`;
    case "sustained_wind": return `Sustained wind to ${fmt.windSpeed(f.value)}`;
    case "leaves_on": return "Trees in leaf catch more wind";
    case "leaves_off": return "Bare trees catch less wind this time of year";
    case "frozen_ground": return "Frozen ground holds roots firm";
    case "soft_ground": return "Thawing, soggy ground lets trees topple";
    case "saturated_ground": return `${fmt.precipitation(f.value)} of rain softens the ground`;
    case "ice": return `${fmt.precipitation(f.value)} of ice`;
    case "wet_snow": return `${fmt.snow(f.value)} of heavy, wet snow`;
    case "snow": return `${fmt.snow(f.value)} of snow`;
    case "thunder": return `Thunderstorms (${Math.round(f.value ?? 0)}% chance)`;
    case "heat": return `Heat (high ${fmt.temperature(f.value)})`;
    case "alert": return f.detail ?? "NWS alert";
  }
}

// ---------- heating (Heating.kt HeatType) ----------

export interface HeatOption {
  id: string;
  /** The mobile label; the prep wording lowercases the part before " (". */
  label: string;
  /** The short chip label the brief sets for Settings › Home heating. */
  short: string;
  needsPower: boolean;
  fuel: string | null;
}

export const HEAT_TYPES: HeatOption[] = [
  { id: "heat_pump", label: "Heat pump (mini-split / air-source)", short: "Heat pump", needsPower: true, fuel: null },
  { id: "geothermal", label: "Geothermal heat pump", short: "Geothermal", needsPower: true, fuel: null },
  { id: "oil", label: "Oil furnace / boiler", short: "Oil", needsPower: true, fuel: "oil" },
  { id: "propane", label: "Propane", short: "Propane", needsPower: true, fuel: "propane" },
  { id: "natural_gas", label: "Natural gas", short: "Natural gas", needsPower: true, fuel: null },
  { id: "kerosene", label: "Kerosene / direct-vent heater", short: "Kerosene", needsPower: true, fuel: "kerosene" },
  { id: "wood", label: "Wood stove / fireplace", short: "Wood stove", needsPower: false, fuel: "wood" },
  { id: "wood_boiler", label: "Wood boiler / wood furnace", short: "Wood boiler", needsPower: true, fuel: "wood" },
  { id: "pellets", label: "Pellet stove", short: "Pellets", needsPower: true, fuel: "pellets" },
  { id: "pellet_boiler", label: "Pellet boiler / pellet furnace", short: "Pellet boiler", needsPower: true, fuel: "pellets" },
  { id: "electric", label: "Electric baseboard / resistance", short: "Electric baseboard", needsPower: true, fuel: null },
];

export const heatById = (ids: string[]): HeatOption[] =>
  ids.map((id) => HEAT_TYPES.find((h) => h.id === id)).filter((h): h is HeatOption => h != null);

/** HeatType.label.substringBefore(" (").lowercase(), as the Kotlin derives the wording. */
const heatWord = (h: HeatOption): string => h.label.split(" (")[0].toLowerCase();

// ---------- preparation wording (OutlookText.kt, verbatim) ----------

/** OutlookText.outagePrep — what to do before a likely outage, shaped by the heating settings. */
export function outagePrep(risk: OutageRisk, heating: HeatOption[]): string[] {
  const kinds = new Set(risk.factors.map((f) => f.kind));
  const winter = kinds.has("ice") || kinds.has("wet_snow") || kinds.has("snow") || kinds.has("frozen_ground");
  const steps: string[] = [
    "Charge phones, power banks and laptops; find flashlights and fresh batteries (skip candles)",
    "Fill the car's gas tank and get some cash, since pumps and card readers need power",
    "Keep fridge and freezer closed during an outage: food stays safe about 4 hours in the fridge, 24–48 in a full freezer",
    "Store drinking water (a gallon per person per day); if you're on a well, fill tubs for flushing",
    "Refill prescriptions; plan for any medical devices that need power",
  ];
  if (heating.length > 0) {
    const powered = heating.filter((h) => h.needsPower).map(heatWord);
    const independent = heating.filter((h) => !h.needsPower).map(heatWord);
    if (powered.length > 0) {
      steps.push(
        `Your ${powered.join(" and ")} won't run without power` +
        (independent.length > 0 ? `; have the ${independent.join(" and ")} ready with fuel inside` : "; plan a warm place to go"),
      );
    }
  } else if (winter) {
    steps.push("Most furnaces and boilers need electricity: plan a safe backup heat source or a warm place to go");
  }
  if (winter) steps.push("Protect pipes: if heat is lost, open cabinet doors and let faucets drip");
  steps.push("Generators only outdoors, at least 20 feet from doors and windows, and test your CO alarms");
  steps.push("Stay at least 30 feet from downed lines and report them to your utility (CMP, Versant, Eversource, NHEC, Unitil or Liberty in ME/NH)");
  return steps;
}

// ---------- frozen pipes (HomeHazards.kt PipeFreeze) ----------

export type PipeFactorKind = "low" | "long_cold" | "no_thaw" | "wind" | "outage";
export interface PipeFactor { kind: PipeFactorKind; value: number | null }
export interface PipeRisk { level: OutageLevel; lowC: number; hoursBelow: number | null; factors: PipeFactor[] }

export const PIPE_THRESHOLD_C = -6.7; // 20 °F, plumbers'/insurers' freezing point (PipeFreeze.kt)
const PIPE_HARD_C = -12.2; // 10 °F
const PIPE_SEVERE_C = -17.8; // 0 °F
const PIPE_WINDY_KPH = 24.0; // 15 mph

/** HomeHazards.kt covering(): the hourly hours inside [fromWall, toWall), or null under 60% coverage. */
function coveringHours(hourly: HourPeriod[], fromWall: string, toWall: string): HourPeriod[] | null {
  const inside = hourly.filter((h) => h.start >= fromWall && h.start < toWall && h.temperatureC != null);
  const step = stepHours(hourly);
  // WHY: durations use browser-local parses of place-wall strings (lib/time's own note); a DST
  // shift inside the window moves coverage by an hour — the mobile avoids this with true instants.
  const spanHours = Math.round((Date.parse(`${toWall.length === 16 ? `${toWall}:00` : toWall}`) -
    Date.parse(`${fromWall.length === 16 ? `${fromWall}:00` : fromWall}`)) / 3_600_000);
  return inside.length > 0 && inside.length * step >= spanHours * 0.6 ? inside : null;
}

/** HomeHazards.kt stepHours(): the forecast's hour spacing, at least 1. */
function stepHours(hourly: HourPeriod[]): number {
  if (hourly.length < 2) return 1;
  const h = Math.round((Date.parse(`${hourly[1].start}:00`) - Date.parse(`${hourly[0].start}:00`)) / 3_600_000);
  return Math.max(h, 1);
}

/** PipeFreeze.estimateHoursBelow — the steady-swing approximation from high and low. */
export function estimateHoursBelow(low: number, high: number | null): number | null {
  if (high == null) return null;
  if (high <= PIPE_THRESHOLD_C) return 24;
  return Math.min(Math.max(Math.round((24 * (PIPE_THRESHOLD_C - low)) / (high - low)), 0), 24);
}

/** PipeFreeze.estimate: the day and the night after it (7 AM → 8 AM next morning). */
export function estimatePipes(day: DayPeriod, hourly: HourPeriod[], outage: OutageRisk | null): PipeRisk | null {
  const from = `${day.date}T07:00`;
  const to = `${addDays(day.date, 1)}T08:00`;
  const hours = coveringHours(hourly, from, to);
  let low: number;
  let high: number | null;
  let hoursBelow: number | null;
  let coldWindKph: number | null;
  if (hours) {
    const temps = hours.map((h) => h.temperatureC as number);
    low = Math.min(...temps);
    high = Math.max(...temps);
    const cold = hours.filter((h) => (h.temperatureC ?? 99) <= PIPE_THRESHOLD_C);
    hoursBelow = cold.length * stepHours(hourly);
    const winds = cold.map((h) => h.windSpeedKph).filter((w): w is number => w != null);
    coldWindKph = winds.length ? winds.reduce((s, w) => s + w, 0) / winds.length : null;
  } else {
    // Mobile reads day.lowC / overnight.tempMinC; the contract's lowC is that minimum.
    if (day.lowC == null) return null;
    low = day.lowC;
    high = day.highC;
    hoursBelow = estimateHoursBelow(low, high);
    // WHY: the contract has no overnight wind mean; the night half's wind speed is its closest number.
    coldWindKph = day.night?.windSpeedKph ?? day.day?.windSpeedKph ?? null;
  }
  if (low > PIPE_THRESHOLD_C) return null;

  const factors: PipeFactor[] = [{ kind: "low", value: low }];
  let level: OutageLevel = low <= PIPE_SEVERE_C ? "VERY_HIGH" : low <= PIPE_HARD_C ? "HIGH" : "ELEVATED";
  if (high != null && high <= 0) {
    factors.push({ kind: "no_thaw", value: high });
    if (high <= PIPE_THRESHOLD_C) level = maxLevel(level, "HIGH");
    if (high <= -9.4 && low <= PIPE_HARD_C) level = "VERY_HIGH";
  }
  if (hoursBelow != null && hoursBelow >= 8) {
    factors.push({ kind: "long_cold", value: hoursBelow });
    if (hoursBelow >= 12) level = maxLevel(level, "HIGH");
  }
  if (coldWindKph != null && coldWindKph >= PIPE_WINDY_KPH) {
    factors.push({ kind: "wind", value: coldWindKph });
    level = bumpLevel(level);
  }
  if (outage && levelRank[outage.level] >= levelRank.HIGH) {
    factors.push({ kind: "outage", value: null });
    level = bumpLevel(level);
  }
  return { level, lowC: low, hoursBelow: hours ? hoursBelow : null, factors };
}

/** HazardSections.kt describe(PipeFactor) — verbatim. */
export function describePipeFactor(f: PipeFactor, fmt: Formatter): string {
  switch (f.kind) {
    case "low": return `Low near ${fmt.temperatureWithUnit(f.value)}`;
    case "long_cold": return `${Math.round(f.value ?? 0)} hours at or below ${fmt.temperatureWithUnit(PIPE_THRESHOLD_C)}`;
    case "no_thaw": return "Stays below freezing all day";
    case "wind": return `Wind ${fmt.windSpeed(f.value)}`;
    case "outage": return "High power outage risk";
  }
}

/** OutlookText.pipePrep — steps to keep pipes from freezing, verbatim. */
export function pipePrep(risk: PipeRisk, heating: HeatOption[], fmt: Formatter): string[] {
  const kinds = new Set(risk.factors.map((f) => f.kind));
  const high = levelRank[risk.level] >= levelRank.HIGH;
  const steps = [
    "Disconnect garden hoses and shut off and drain outdoor faucets",
    "Open cabinet doors under sinks on outside walls so warm air reaches the pipes",
  ];
  if (high) steps.push("Let faucets on outside walls drip slowly overnight, hot and cold");
  steps.push(`Keep the heat at ${fmt.temperatureWithUnit(12.8)} or warmer day and night, even if you're away`);
  if (high) steps.push("Check unheated spaces: crawl spaces, garages, basements, and well or pump lines. Plug in heat tape where you have it");
  if (kinds.has("wind")) steps.push("Close garage doors and foundation vents; wind drives cold into walls and crawl spaces");
  steps.push("Know where your main water shutoff is");
  if (kinds.has("outage")) {
    const backup = heating.filter((h) => !h.needsPower).map(heatWord);
    if (backup.length > 0) steps.push(`If the power goes out, keep the ${backup.join(" and ")} going to protect the pipes`);
    steps.push(`If the power is out for long and the house drops below ${fmt.temperatureWithUnit(4.4)}, shut off the main and drain the lines`);
  }
  if (risk.level === "VERY_HIGH") {
    steps.push("If a pipe freezes, open the faucet and warm the pipe with a hair dryer or space heater, never an open flame");
  }
  return steps;
}

// ---------- morning frost & black ice (HomeHazards.kt MorningIceEstimator) ----------

export type Likelihood = "possible" | "likely";
const L_RANK: Record<Likelihood, number> = { possible: 0, likely: 1 };
const maxLikely = (a: Likelihood | null, b: Likelihood): Likelihood | null =>
  a == null || L_RANK[b] > L_RANK[a] ? b : a;

export type IceReason = "clear_calm" | "freezing_rain" | "rain_then_freeze" | "melt_refreeze";
export interface MorningIce {
  frost: Likelihood | null;
  blackIce: Likelihood | null;
  reasons: IceReason[];
  lowC: number;
  /** The coldest hour as a place-wall string ("2026-12-19T05:00"), when the hourly covers it. */
  coldestAt: string | null;
}

interface NightSummary {
  lowC: number;
  /** The coldest hour's place-wall string ("2026-12-19T05:00"), when the hourly covers the night. */
  coldestAt: string | null;
  dewAtLowC: number | null;
  humidityPct: number | null;
  skyCoverPct: number | null;
  windKph: number | null;
  rainMm: number;
  iceMm: number;
  warmestBeforeC: number | null;
}

/** Units.kt dewpointC — the Magnus formula, from temp and relative humidity (%). */
function dewpointC(tempC: number, humidityPercent: number): number | null {
  if (humidityPercent <= 0 || humidityPercent > 100) return null;
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(humidityPercent / 100) + (a * tempC) / (b + tempC);
  return (b * gamma) / (a - gamma);
}

/** MorningIceEstimator.fromHourly: the evening-before → 9 AM cooling window. */
function nightFromHourly(date: string, hourly: HourPeriod[], previousDate: string): NightSummary | null {
  const from = `${previousDate}T18:00`;
  const to = `${date}T09:00`;
  const hours = coveringHours(hourly, from, to);
  if (!hours) return null;
  const withTemp = hours.filter((h) => h.temperatureC != null);
  if (withTemp.length === 0) return null;
  const coldest = withTemp.reduce((a, b) => ((b.temperatureC as number) < (a.temperatureC as number) ? b : a));
  const wetFrom = `${previousDate}T06:00`;
  const wetTo = `${date}T08:00`;
  // The wet window starts the previous morning — outside the night window, so scan the full list
  // (mobile filters `hourly`, not `hours`, for exactly this reason).
  const wet = hourly.filter((h) => h.start >= wetFrom && h.start < wetTo);
  // Rain is liquid falling above freezing; snow hours don't wet the road the same way.
  // WHY <0.1 cm: the Kotlin's threshold is 1 mm of snow; the contract sends cm.
  const rainHours = wet.filter((h) => (h.temperatureC ?? 0) > 0.5 && (h.snowCm ?? 0) < 0.1);
  const rain = rainHours.reduce((s, h) => s + (h.precipMm ?? (h.precipProb != null && h.precipProb >= 60 ? 0.5 : 0)), 0);
  const dark = hours.filter((h) => h.start < `${date}T07:00`);
  const sky = dark.map((h) => h.skyCover).filter((c): c is number => c != null);
  const wind = dark.map((h) => h.windSpeedKph).filter((w): w is number => w != null);
  const humid = coldest.humidity != null ? coldest.humidity * 100 : null; // contract fraction → Kotlin %
  return {
    lowC: coldest.temperatureC as number,
    coldestAt: coldest.start.slice(0, 16),
    dewAtLowC: coldest.dewpointC ?? (coldest.temperatureC != null && humid != null ? dewpointC(coldest.temperatureC, humid) : null),
    humidityPct: humid,
    skyCoverPct: sky.length ? Math.round((sky.reduce((s, c) => s + c, 0) / sky.length) * 100) : null,
    windKph: wind.length ? wind.reduce((s, w) => s + w, 0) / wind.length : null,
    rainMm: rain,
    iceMm: wet.reduce((s, h) => s + (h.iceMm ?? 0), 0),
    warmestBeforeC: wet.map((h) => h.temperatureC).filter((t): t is number => t != null).reduce<number | null>((m, t) => (m == null || t > m ? t : m), null),
  };
}

/** MorningIceEstimator.fromDaily beyond the hourly reach. */
function nightFromDaily(previous: DayPeriod): NightSummary | null {
  // WHY: the contract's DayPeriod has no overnight PeriodStats (mean humidity/sky/wind); use the
  // daily low/high, the range midpoints, and the night half's wind — the closest equivalents,
  // which is exactly what the mobile does when its own detail parse is thin.
  const low = previous.lowC;
  if (low == null) return null;
  const precip = previous.precipMm ?? 0;
  // Liquid mm ≈ depth cm at the mobile's 10:1 snow-to-liquid split (mm/10; the contract sends cm).
  const snowWaterMm = previous.snowCm ?? 0;
  const warm = previous.highC;
  const rain = (warm ?? 0) > 1.0 ? Math.max(precip - snowWaterMm, 0) : 0;
  const humidMid = previous.humidityRange ? (previous.humidityRange[0] + previous.humidityRange[1]) / 2 : null;
  const cloudMid = previous.cloudRange ? (previous.cloudRange[0] + previous.cloudRange[1]) / 2 : null;
  return {
    lowC: low,
    coldestAt: null,
    dewAtLowC: null,
    humidityPct: humidMid != null ? humidMid * 100 : null,
    skyCoverPct: cloudMid != null ? Math.round(cloudMid * 100) : null,
    windKph: previous.night?.windSpeedKph ?? previous.day?.windSpeedKph ?? null,
    rainMm: rain,
    iceMm: previous.iceMm ?? 0,
    warmestBeforeC: warm,
  };
}

/**
 * MorningIceEstimator.estimate for the morning of `date` (needs the hourly, else the previous
 * day's summary). Returns null when nothing forms or the morning has already passed — the
 * mobile's own cutoff, so a stale "today" row loses its chips as the day warms.
 */
export function estimateMorningIce(
  day: DayPeriod,
  previous: DayPeriod | null,
  hourly: HourPeriod[],
  zone: string | null,
  snowOnGround: boolean,
  nowMs: number,
): MorningIce | null {
  if (nowMs > wallToEpoch(`${day.date}T10:00`, zone)) return null;
  const previousDate = previous?.date ?? addDays(day.date, -1);
  const n = nightFromHourly(day.date, hourly, previousDate) ?? (previous ? nightFromDaily(previous) : null);
  if (!n || n.lowC > 2.5) return null;

  const reasons: IceReason[] = [];
  const damp = n.dewAtLowC != null
    ? n.dewAtLowC >= n.lowC - 4
    : n.humidityPct != null
      ? n.humidityPct >= 70
      : true;
  const clear = (n.skyCoverPct ?? 100) <= 40;
  const partly = (n.skyCoverPct ?? 100) <= 65;
  const calm = (n.windKph ?? 99) <= 11;
  const light = (n.windKph ?? 99) <= 16;
  const frost: Likelihood | null =
    n.lowC <= 0.0 && clear && calm && damp ? "likely"
      : n.lowC <= 1.5 && partly && light && damp ? "possible"
        : n.lowC <= -1.0 && light && damp && (n.humidityPct ?? 0) >= 80 ? "possible"
          : null;
  if (frost != null && (clear || partly)) reasons.push("clear_calm");

  let blackIce: Likelihood | null = null;
  if (n.iceMm >= 0.25 && n.lowC <= 0.5) {
    blackIce = "likely";
    reasons.push("freezing_rain");
  }
  // Recalibrated with core/HomeHazards.kt (2026-12-26): residual wetness plus a chilly clear
  // night is FROST, not black ice — needs real water and a real freeze.
  if (n.rainMm >= 1.0 && n.lowC <= 0.0) {
    const likely = n.rainMm >= 2.5 && n.lowC <= -2.0;
    blackIce = maxLikely(blackIce, likely ? "likely" : "possible");
    reasons.push("rain_then_freeze");
  }
  if (snowOnGround && (n.warmestBeforeC ?? -99) >= 3.0 && n.lowC <= -2.0) {
    blackIce = maxLikely(blackIce, "possible");
    reasons.push("melt_refreeze");
  }
  if (frost == null && blackIce == null) return null;
  // Core's 2026-12-26 gate: a merely-possible frost above a real freeze is a wet lawn, not a card.
  if (blackIce == null && frost === "possible" && n.lowC > 0.5) return null;
  return { frost, blackIce, reasons: [...new Set(reasons)], lowC: n.lowC, coldestAt: n.coldestAt };
}

/**
 * Snow-on-ground for the melt-refreeze rule.
 * WHY (approximation, per the brief): the mobile keeps a snow-cover state in its mud model;
 * the web approximates it from /api/history — any day's snowfall in the last 5 observed days —
 * plus forecast snow that fell but hasn't melted since. Occasional misses (deep cold keeping
 * old snow past 5 days) only skip the least common black-ice reason.
 */
export function snowOnGround(date: string, history: HistoryResponse | null, daily: DayPeriod[]): boolean {
  const floor = addDays(date, -5);
  if (history?.days.some((d) => d.date >= floor && d.date < date && (d.snowCm ?? 0) > 0)) return true;
  return daily.some((d) => d.date >= floor && d.date < date && (d.snowCm ?? 0) > 0);
}

/** HazardSections.kt iceColor: black ice first, else the frost blue. */
export const ICE_BLUE = "#3B8EEA";
export function iceColor(ice: MorningIce): string {
  if (ice.blackIce === "likely") return OUTAGE_COLORS.HIGH;
  if (ice.blackIce === "possible") return OUTAGE_COLORS.ELEVATED;
  return ICE_BLUE;
}

/** HazardSections.kt iceTitle. */
export function iceTitle(ice: MorningIce): string {
  const parts = [
    ice.blackIce ? `black ice ${ice.blackIce}` : null,
    ice.frost ? `frost ${ice.frost}` : null,
  ].filter(Boolean);
  return `Morning: ${parts.join(", ")}`;
}

/** HazardSections.kt IcePanel reason wording. */
export const ICE_REASON_LABELS: Record<IceReason, string> = {
  clear_calm: "Clear, calm night",
  freezing_rain: "Freezing rain",
  rain_then_freeze: "Wet roads freeze",
  melt_refreeze: "Snowmelt refreezes",
};

/** OutlookText.iceTips — verbatim. */
export function iceTips(ice: MorningIce): string[] {
  const tips: string[] = [];
  if (ice.blackIce) {
    tips.push("Bridges, overpasses, shaded curves and the end of driveways ice over first");
    tips.push("Drive slowly, leave extra room, and brake and steer gently");
    tips.push("Put salt or sand on steps and walkways before you head out");
  }
  if (ice.frost) {
    tips.push("Leave 10 minutes to clear the windshield, or cover it overnight");
    if (!ice.blackIce) tips.push("Frost can make bridges and shaded spots slick early in the morning");
  }
  return tips;
}

// ---------- per-day bundle ----------

export interface DayHazards {
  /** The estimator always answers (LOW included); panels check hasRisk/level before showing. */
  outage: OutageRisk;
  pipes: PipeRisk | null;
  ice: MorningIce | null;
}

/**
 * All three trackers for one day, in the mobile dependency order (outage first — the pipe model
 * bumps on a HIGH outage). Cheap enough to run for seven days per render.
 */
export function dayHazards(
  day: DayPeriod,
  daily: DayPeriod[],
  hourly: HourPeriod[],
  alerts: WeatherAlertItem[],
  history: HistoryResponse | null,
  zone: string | null,
  nowMs = Date.now(),
): DayHazards {
  const outage = estimateOutage(day, alerts, zone);
  const index = daily.findIndex((d) => d.date === day.date);
  const previous = index > 0 ? daily[index - 1] : null;
  const pipes = estimatePipes(day, hourly, outage);
  const ice = estimateMorningIce(day, previous, hourly, zone, snowOnGround(day.date, history, daily), nowMs);
  return { outage, pipes, ice };
}
