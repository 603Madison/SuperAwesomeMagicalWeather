import type { Condition, WeatherAlertItem } from "./types";
import type { ClosureBand } from "./closures";
import type { DriveLevel } from "./drive";
import { alertCategory } from "./api";

export type ThemeMode = "system" | "light" | "dark";

/**
 * Settings › Theme color. The family four (Aurora/Violet/Ocean/Ember, the siblings' CSS) plus the
 * phone app's own themes ported from shared/.../ui/theme/Themes.kt: brand (that file's NORTHVANE,
 * the existing Blues palette), six static app palettes whose [data-palette] token blocks styles.css
 * carries (schemeFrom's lerp math, precomputed at build time), and two DYNAMIC ones — live-sky and
 * temperature — whose tokens JS computes from the current conditions/temperature, exactly like the
 * phone (see applyDynamicTokens). "app-aurora" is the phone's Aurora theme; the family "aurora"
 * (the default) stays untouched.
 */
export type PaletteId =
  | "brand" | "aurora" | "violet" | "ocean" | "ember"
  | "harbor" | "evergreen" | "maple" | "lupine" | "app-aurora" | "driftwood"
  | "live-sky" | "temperature";

/**
 * Settings swatches: primary + secondary per palette, dark and light sets — the same hexes the
 * stylesheet carries in its --pd-…/--pl-… blocks (the siblings' PALETTES list, same idea).
 * The four family entries; brand moved to APP_PALETTES (the App-themes row shows it first).
 */
export const PALETTES: { id: PaletteId; name: string; dark: [string, string]; light: [string, string] }[] = [
  { id: "aurora", name: "Aurora", dark: ["#cdbdff", "#62e0b3"], light: ["#6a3fd6", "#00805e"] },
  { id: "violet", name: "Violet", dark: ["#cfbdff", "#ffb1c8"], light: ["#5b3fd1", "#8e3f5c"] },
  { id: "ocean", name: "Ocean", dark: ["#a6c8ff", "#5dd5e8"], light: ["#1d5fc9", "#00788a"] },
  { id: "ember", name: "Ember", dark: ["#ffb59a", "#ffb1c8"], light: ["#b4471a", "#9c3f60"] },
];

/**
 * Themes.kt AppTheme entries (labels and descriptions verbatim). Swatches: the static ones are the
 * exact palette() hexes; the dynamic ones show a representative state (live-sky under a clear day,
 * temperature at 55 °F) — live values get applied by applyDynamicTokens anyway.
 */
export const APP_PALETTES: {
  id: PaletteId; name: string; description: string;
  dark: [string, string]; light: [string, string];
}[] = [
  { id: "brand", name: "Brand", description: "Clean, bright blue", dark: ["#8db4ff", "#7ccbf2"], light: ["#2563eb", "#0e7fb8"] },
  { id: "harbor", name: "Harbor", description: "Sea glass and Casco Bay fog", dark: ["#6FD3CF", "#8FB8C9"], light: ["#0F7C80", "#3F6E80"] },
  { id: "evergreen", name: "Evergreen", description: "White pine and granite", dark: ["#7FCB95", "#A6B8AE"], light: ["#2E6B45", "#5D7366"] },
  { id: "maple", name: "Maple", description: "Sugar maple reds and amber", dark: ["#FF8F6B", "#F2C46B"], light: ["#B83A1E", "#B7791F"] },
  { id: "lupine", name: "Lupine", description: "Roadside lupine purples", dark: ["#C3A6FF", "#F2A7D8"], light: ["#6A3FC4", "#B0458F"] },
  { id: "app-aurora", name: "Aurora", description: "Northern lights over a night sky", dark: ["#6EF2B0", "#B28CFF"], light: ["#128A5B", "#6A4BC4"] },
  { id: "driftwood", name: "Driftwood", description: "Warm sand and weathered gray", dark: ["#E0B98A", "#B4A99B"], light: ["#8A5A2B", "#6F655B"] },
  { id: "live-sky", name: "Live sky", description: "Follows the sky: sunny blues, storm grays, snowy whites, night navy", dark: ["#6da1e6", "#73b2eb"], light: ["#1E6FD9", "#4494e3"] },
  { id: "temperature", name: "Temperature", description: "Shifts from icy blue to summer amber with the temperature", dark: ["#8ebc85", "#5e906b"], light: ["#5d9f51", "#5e906b"] },
];

/** The dynamic app themes (Themes.kt ThemeKind.DYNAMIC). */
export const DYNAMIC_PALETTES: readonly PaletteId[] = ["live-sky", "temperature"];

/** Themes.kt ThemeWeather: what the dynamic themes react to. */
export interface ThemeWeather {
  condition: Condition;
  isDay: boolean;
  temperatureC: number | null;
}

const hexToRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbToHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
/** Compose lerp(a, b, t) per channel. */
const lerpHex = (a: string, b: string, t: number) => {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
};

/** Themes.kt on(): dark ink on bright colors, white elsewhere. */
const onColor = (h: string) => {
  const [r, g, b] = hexToRgb(h);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.45 ? "#111111" : "#ffffff";
};

/** Themes.kt Palette (the seeds one theme × brightness produces). */
interface ThemePalette {
  primary: string;
  secondary: string;
  tertiary: string;
  backgroundTop: string;
  backgroundBottom: string;
  hero: [string, string] | null;
}

/**
 * Themes.kt skyPalette: the LIVE_SKY condition table (same bucket order as the Kotlin's when),
 * keyed by the contract's condition strings. isPrecipitation is rain/showers here (the contract
 * folds sleet/freezing-rain/rain-snow into wintry_mix, which takes the snow bucket instead).
 */
function skyPalette(w: ThemeWeather, dark: boolean): ThemePalette {
  const c = w.condition;
  const sky =
    c === "thunderstorm" || c === "tornado" || c === "hurricane" || c === "tropical_storm"
      ? { primary: "#7B5EA7", lightTop: "#D9D3E6", lightBottom: "#F1EEF6", darkTop: "#1D1729", darkBottom: "#0D0A14" }
      : c === "snow" || c === "blizzard" || c === "wintry_mix"
        ? { primary: "#4A7FB0", lightTop: "#E3ECF7", lightBottom: "#FAFCFF", darkTop: "#1A2433", darkBottom: "#0C121B" }
        : c === "rain" || c === "showers"
          ? { primary: "#2F6F8F", lightTop: "#CFDCE5", lightBottom: "#EEF3F6", darkTop: "#13222C", darkBottom: "#0A1218" }
          : c === "fog" || c === "haze" || c === "smoke" || c === "dust"
            ? { primary: "#7A8794", lightTop: "#E4E6E8", lightBottom: "#F5F6F7", darkTop: "#1E2124", darkBottom: "#0E1012" }
            : c === "cloudy" || c === "mostly_cloudy"
              ? { primary: "#5B6F86", lightTop: "#DCE2EA", lightBottom: "#F2F4F7", darkTop: "#1C232D", darkBottom: "#0D1117" }
              : !w.isDay
                ? { primary: "#7F95F0", lightTop: "#D9DEF5", lightBottom: "#F3F4FB", darkTop: "#0B1030", darkBottom: "#04060F" }
                : { primary: "#1E6FD9", lightTop: "#BFDDFB", lightBottom: "#EEF6FF", darkTop: "#0E2A4F", darkBottom: "#081426" };
  const primary = dark ? lerpHex(sky.primary, "#FFFFFF", 0.35) : sky.primary;
  return {
    primary,
    secondary: lerpHex(primary, "#7CCBF2", 0.4),
    tertiary: "#E0A030",
    backgroundTop: dark ? sky.darkTop : sky.lightTop,
    backgroundBottom: dark ? sky.darkBottom : sky.lightBottom,
    hero: null,
  };
}

/** Themes.kt TemperatureStops (°F) — READ them there; this mirrors the file, lerp in RGB. */
const TEMPERATURE_STOPS: [number, string][] = [
  [-10, "#5B5BD6"], [15, "#2E7FD9"], [32, "#1FA2B8"], [50, "#2FA36B"],
  [65, "#B8961E"], [80, "#E07B2A"], [95, "#D23B3B"],
];

/** Themes.kt temperatureColor: the °F-stops accent for a temperature in °C (55 °F without one). */
export function temperatureColor(celsius: number | null | undefined): string {
  const f = celsius == null ? 55 : (celsius * 9) / 5 + 32;
  if (f <= TEMPERATURE_STOPS[0][0]) return TEMPERATURE_STOPS[0][1];
  for (let i = 1; i < TEMPERATURE_STOPS.length; i++) {
    const [f0, c0] = TEMPERATURE_STOPS[i - 1];
    const [f1, c1] = TEMPERATURE_STOPS[i];
    if (f <= f1) return lerpHex(c0, c1, (f - f0) / (f1 - f0));
  }
  return TEMPERATURE_STOPS[TEMPERATURE_STOPS.length - 1][1];
}

/** Themes.kt temperaturePalette. */
function temperaturePalette(celsius: number | null, dark: boolean): ThemePalette {
  const accent = temperatureColor(celsius);
  const primary = dark ? lerpHex(accent, "#FFFFFF", 0.3) : accent;
  return {
    primary,
    secondary: lerpHex(accent, "#607D8B", 0.45),
    tertiary: temperatureColor(celsius == null ? null : celsius + 15),
    backgroundTop: dark ? lerpHex("#0B0F17", accent, 0.3) : lerpHex("#FFFFFF", accent, 0.26),
    backgroundBottom: dark ? "#07090F" : lerpHex("#FFFFFF", accent, 0.05),
    // hero = [lerp(accent, black, .55/.3), dark ? lerp(accent, black, .25) : lerp(accent, white, .1)]
    hero: [
      lerpHex(accent, "#000000", dark ? 0.55 : 0.3),
      dark ? lerpHex(accent, "#000000", 0.25) : lerpHex(accent, "#FFFFFF", 0.1),
    ],
  };
}

/**
 * The static app themes' hero gradient overrides (Themes.kt palette(), the hero() calls) — while
 * one of these is selected the backdrop and hero card draw it instead of the condition sky,
 * exactly how the phone's Backdrop.hero replaces the sky gradient. NORTHVANE/brand has no hero
 * (the Kotlin keeps the condition sky there), and family palettes never override.
 */
const APP_HEROES: Partial<Record<PaletteId, { dark: [string, string]; light: [string, string] }>> = {
  harbor: { dark: ["#0A3A40", "#1D6066"], light: ["#0F5E66", "#3F9EA3"] },
  evergreen: { dark: ["#14301F", "#2C5A3B"], light: ["#1F4D33", "#4F8A60"] },
  maple: { dark: ["#5E1A0D", "#8E3A1A"], light: ["#9C2A14", "#E07B2A"] },
  lupine: { dark: ["#2C1A55", "#563A8C"], light: ["#4B2A8F", "#9A6BD8"] },
  "app-aurora": { dark: ["#0B1E3A", "#1B6B5A"], light: ["#13294B", "#2E8B6A"] },
  driftwood: { dark: ["#3D2B1A", "#6B5236"], light: ["#6B4A2B", "#B08C63"] },
};

/**
 * The app theme's gradient override for the backdrop/hero, or null to keep the condition sky.
 * live-sky paints its condition-keyed background (that IS its theme — a live sky, per Themes.kt's
 * "Follows the sky"); temperature uses its computed hero; statics use the palette's hero stops.
 */
export function themeHero(palette: PaletteId, dark: boolean, weather: ThemeWeather): [string, string] | null {
  const hero = APP_HEROES[palette];
  if (hero) return dark ? hero.dark : hero.light;
  if (palette === "live-sky") {
    const p = skyPalette(weather, dark);
    return [p.backgroundTop, p.backgroundBottom];
  }
  if (palette === "temperature") return temperaturePalette(weather.temperatureC, dark).hero;
  return null;
}

/**
 * schemeFrom's token math for the dynamic themes: containers/on-colors derived exactly like
 * Themes.kt does (container = lerp(neutral, color, 0.32/0.16); onPrimaryContainer = lerp(primary,
 * white 0.7 / black 0.55); onSecondaryContainer 0.75/0.6; onTertiaryContainer 0.7/0.55). Written
 * as the same `--pd-*`, `--pl-*` tokens the static [data-palette] blocks carry, so the stylesheet's
 * scheme mapping needs no knowledge of which kind a theme is.
 */
function schemeTokens(pal: ThemePalette, dark: boolean): Record<string, string> {
  const neutral = dark ? "#0B0F17" : "#FFFFFF";
  const p = dark ? "--pd-" : "--pl-";
  const container = (c: string) => lerpHex(neutral, c, dark ? 0.32 : 0.16);
  const onContainer = (c: string, on: number, off: number) => lerpHex(c, dark ? "#FFFFFF" : "#000000", dark ? on : off);
  return {
    [`${p}primary`]: pal.primary, [`${p}on-primary`]: onColor(pal.primary),
    [`${p}primary-container`]: container(pal.primary), [`${p}on-primary-container`]: onContainer(pal.primary, 0.7, 0.55),
    [`${p}secondary`]: pal.secondary, [`${p}on-secondary`]: onColor(pal.secondary),
    [`${p}secondary-container`]: container(pal.secondary), [`${p}on-secondary-container`]: onContainer(pal.secondary, 0.75, 0.6),
    [`${p}tertiary`]: pal.tertiary, [`${p}on-tertiary`]: onColor(pal.tertiary),
    [`${p}tertiary-container`]: container(pal.tertiary), [`${p}on-tertiary-container`]: onContainer(pal.tertiary, 0.7, 0.55),
    [`${p}glow-1`]: pal.hero ? pal.hero[0] : pal.primary,
    [`${p}glow-2`]: pal.hero ? pal.hero[1] : pal.secondary,
  };
}

let dynamicVars: string[] = [];

/** Live (weather-driven) token writing for the two dynamic themes; statics live in styles.css. */
function applyDynamicTokens(palette: PaletteId, weather: ThemeWeather): void {
  const root = document.documentElement;
  for (const name of dynamicVars) root.style.removeProperty(name);
  dynamicVars = [];
  if (!DYNAMIC_PALETTES.includes(palette)) return;
  const map = {
    ...schemeTokens(palette === "live-sky" ? skyPalette(weather, true) : temperaturePalette(weather.temperatureC, true), true),
    ...schemeTokens(palette === "live-sky" ? skyPalette(weather, false) : temperaturePalette(weather.temperatureC, false), false),
  };
  for (const [name, value] of Object.entries(map)) root.style.setProperty(name, value);
  dynamicVars = Object.keys(map);
}

/**
 * Put the palette, scheme and warning state on the document root; styles.css maps them onto the
 * semantic tokens (no inline var overrides — the family architecture from Music/Health). Only the
 * condition-driven sky stays inline: --hero-top/--hero-bottom via applyBackdrop below. The two
 * DYNAMIC app themes are the exception: their `--pd-*`, `--pl-*` tokens are computed from the current
 * weather and written inline (applyDynamicTokens), like the phone recomputes its palette.
 */
export function applyPalette(
  dark: boolean,
  warning: boolean,
  bold = false,
  palette: PaletteId = "aurora",
  weather: ThemeWeather = { condition: "clear", isDay: true, temperatureC: null },
): void {
  const root = document.documentElement;
  root.dataset.scheme = dark ? "dark" : "light";
  root.dataset.palette = palette;
  applyDynamicTokens(palette, weather);
  // Mobile parity: Models.kt hasActiveWarning — only a WARNING-level alert flips Today red; the
  // stylesheet repaints through its :root[data-warning][data-scheme=…] blocks.
  if (warning) root.dataset.warning = ""; else delete root.dataset.warning;
  // Settings › Bold text, like the Music/Health web apps and a phone’s own accessibility setting.
  if (bold) root.dataset.bold = ""; else delete root.dataset.bold;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0B1220" : "#F5F7FB");
}

/** The mobile app's ui/.../WeatherColors.kt skyGradient, keyed by the contract's `condition` strings. */
export function skyGradient(condition: Condition, isDay: boolean, dark: boolean): [string, string] {
  let colors: [string, string];
  if (condition === "thunderstorm" || condition === "tornado" || condition === "hurricane" || condition === "tropical_storm") {
    colors = ["#2B3447", "#4B3F6B"];
  } else if (condition === "snow" || condition === "blizzard" || condition === "wintry_mix") {
    colors = isDay ? ["#7F9CC0", "#B8CBE0"] : ["#2F3E57", "#51637E"];
  } else if (condition === "rain" || condition === "showers") {
    colors = isDay ? ["#4F6D8F", "#7E95AD"] : ["#1F2A3D", "#3A4A63"];
  } else if (condition === "cloudy" || condition === "mostly_cloudy" || condition === "fog" ||
    condition === "haze" || condition === "smoke" || condition === "dust") {
    colors = isDay ? ["#6E8299", "#A3B2C4"] : ["#232C3B", "#3D4859"];
  } else {
    colors = isDay ? ["#2F7BE0", "#6FB7F2"] : ["#0F1B3D", "#283D6E"];
  }
  // Dark theme deepens each stop by (0.62, 0.64, 0.72), like WeatherColors.kt.
  if (dark) {
    const f = [0.62, 0.64, 0.72];
    colors = colors.map((c) => rgbToHex(hexToRgb(c).map((v, i) => v * f[i]))) as [string, string];
  }
  return colors;
}

/** The mobile app's ui/.../WeatherColors.kt warningGradient, for the hero card while a warning is in effect. */
export function warningGradient(dark: boolean): [string, string] {
  return dark ? ["#5E1212", "#8E2424"] : ["#A51D1D", "#E04B4B"];
}

export const ALERT_COLORS: Record<string, string> = {
  warning: "#D32F2F", watch: "#EF6C00", advisory: "#E0A800", statement: "#1E88E5", other: "#607D8B",
};

export const alertColor = (alert: WeatherAlertItem) => ALERT_COLORS[alertCategory(alert)];

/**
 * Models.kt hasActiveWarning: a WARNING-category alert whose ends (else expires) time hasn't
 * passed yet turns the whole Today screen red. Watches don't (they color their own banner).
 */
export function hasWarningLevel(alerts: WeatherAlertItem[]): boolean {
  const now = Date.now();
  return alerts.some((a) => {
    if (alertCategory(a) !== "warning") return false;
    const until = a.ends ?? a.expires;
    return until == null || new Date(until).getTime() > now;
  });
}

/** The mobile app's ui/.../AirSections.kt AQI category colors (#D32F2F fills the UNHEALTHY slot the docs left out). */
export function aqiColor(aqi: number): string {
  if (aqi <= 50) return "#3FA34D";
  if (aqi <= 100) return "#D4B000";
  if (aqi <= 150) return "#EF7D1A";
  if (aqi <= 200) return "#D32F2F";
  if (aqi <= 300) return "#8E3FA0";
  return "#7E0023";
}

export function aqiCategory(aqi: number): string {
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Moderate";
  if (aqi <= 150) return "Unhealthy for sensitive groups";
  if (aqi <= 200) return "Unhealthy";
  if (aqi <= 300) return "Very unhealthy";
  return "Hazardous";
}

/** The mobile app's ui/.../AirSections.kt uvColor levels. */
export function uvColor(uv: number): string {
  if (uv < 3) return "#3FA34D";
  if (uv < 6) return "#D4B000";
  if (uv < 8) return "#EF7D1A";
  if (uv < 11) return "#D32F2F";
  return "#8E3FA0";
}

/** The mobile app's ui/.../TemperatureRange.kt: the cool→warm→hot bar behind each 7-day row. */
export const TEMP_BAR = ["#5AA9F7", "#F7B955", "#F2784B"];

/**
 * OutlookSections.kt bandColor: the 0–100 activity score bands
 * (ScoreBand.of: ≥80 great, ≥60 good, ≥40 fair, ≥20 poor, else bad).
 */
export const SCORE_BANDS: { min: number; color: string; label: string }[] = [
  { min: 80, color: "#2E9E5B", label: "Great" },
  { min: 60, color: "#7CB342", label: "Good" },
  { min: 40, color: "#E0A800", label: "Fair" },
  { min: 20, color: "#EF6C00", label: "Poor" },
  { min: 0, color: "#D32F2F", label: "Bad" },
];

export function scoreBand(score: number): { color: string; label: string } {
  return SCORE_BANDS.find((b) => score >= b.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1];
}

/** OutlookSections.kt pollenColor on the Google Pollen 0–5 index. */
export function pollenColor(index: number | null | undefined): string {
  const i = index == null ? 0 : Math.round(index);
  if (i <= 0) return "#9E9E9E";
  if (i === 1) return "#4CAF50";
  if (i === 2) return "#9CCC65";
  if (i === 3) return "#FFC107";
  if (i === 4) return "#FF7043";
  return "#D32F2F";
}

/** OutlookText.pollenCategory, verbatim. */
export function pollenCategory(index: number | null | undefined): string {
  if (index == null) return "Out of season";
  const i = Math.round(index);
  if (i <= 0) return "None";
  if (i === 1) return "Very low";
  if (i === 2) return "Low";
  if (i === 3) return "Moderate";
  if (i === 4) return "High";
  return "Very high";
}

/**
 * Storm-v2 (issue #26) ladders, the app's hazard colors (Models.kt OutageLevel palette):
 * closure bands POSSIBLE #E0A800, LIKELY #EF6C00, SHUT #D32F2F; the drive ladder mirrors the
 * phone's StormCard2.driveColor exactly — #4CAF7A→#D32F2F with the issue's slush blue on CAUTION
 * (bad, but not a warning color).
 */
export const CLOSURE_BAND_COLORS: Record<ClosureBand, string> = {
  NONE: "#8A8F98", POSSIBLE: "#E0A800", LIKELY: "#EF6C00", SHUT: "#D32F2F",
};

export const DRIVE_COLORS: Record<DriveLevel, string> = {
  GOOD: "#4CAF7A", WATCH: "#E0A800", CAUTION: "#64B5F6", POOR: "#EF6C00", STAY_HOME: "#D32F2F",
};

/**
 * The storm intensity strip's hazard palette (issue #26): ui/.../WeatherIcon.kt is the single
 * source of truth — Flake #BFE0FF (snow), Drop #4A9BEF (rain), Mist #AAB6C6 (ice/glaze; the icon
 * also draws its WIND lines in Mist), Bolt #FFB020 (thunder) — so the bars match the icons they
 * sit next to (the phone's StormCard2.kt keeps the same three StormBar hexes). The wind ticks
 * ride one line color: onSurfaceVariant, #A9B4C6 dark / #4B5565 light, carried as the token.
 */
export const STORM_ICON_COLORS = {
  snow: "#BFE0FF",
  rain: "#4A9BEF",
  ice: "#AAB6C6",
  wind: "var(--on-surface-variant)",
  thunder: "#FFB020",
} as const;

/** SeasonalSections.kt dryColor: the laundry drying index levels. */
export const CAUTION_ORANGE = "#EF7D1A";
export function dryColor(index: number): string {
  if (index >= 70) return "#2E9E5B";
  if (index >= 45) return "#D4B000";
  if (index > 0) return CAUTION_ORANGE;
  return "#8A8F98";
}

/** HazardSections.kt sapColor levels. */
export function sapColor(rating: "none" | "light" | "good" | "great"): string {
  if (rating === "great") return "#2E9E5B";
  if (rating === "good") return "#D9822B";
  if (rating === "light") return "#C9A227";
  return "#8A8F98";
}

/** SeasonalSections.kt FoliageGradient: green→yellow→orange→red→brown along the leaf bar. */
export const FOLIAGE_GRADIENT = ["#4F8F3A", "#C9B23A", "#E8892B", "#C0392B", "#8D6E63"];

/** Paint the full-screen backdrop (the app is a transparent scaffold over the sky gradient). */
export function applyBackdrop(top: string, bottom: string): void {
  const root = document.documentElement;
  root.style.setProperty("--hero-top", top);
  root.style.setProperty("--hero-bottom", bottom);
}
