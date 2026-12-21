import type { Condition, WeatherAlertItem } from "./types";
import type { ClosureBand } from "./closures";
import type { DriveLevel } from "./drive";
import { alertCategory } from "./api";

export type ThemeMode = "system" | "light" | "dark";

/** The palettes Settings › Theme color offers: the family four plus our Brand (mobile BrandColors.kt). */
export type PaletteId = "brand" | "aurora" | "violet" | "ocean" | "ember";

/**
 * Settings swatches: primary + secondary per palette, dark and light sets — the same hexes the
 * stylesheet carries in its --pd-…/--pl-… blocks (the siblings' PALETTES list, same idea).
 */
export const PALETTES: { id: PaletteId; name: string; dark: [string, string]; light: [string, string] }[] = [
  { id: "aurora", name: "Aurora", dark: ["#cdbdff", "#62e0b3"], light: ["#6a3fd6", "#00805e"] },
  { id: "violet", name: "Violet", dark: ["#cfbdff", "#ffb1c8"], light: ["#5b3fd1", "#8e3f5c"] },
  { id: "ocean", name: "Ocean", dark: ["#a6c8ff", "#5dd5e8"], light: ["#1d5fc9", "#00788a"] },
  { id: "ember", name: "Ember", dark: ["#ffb59a", "#ffb1c8"], light: ["#b4471a", "#9c3f60"] },
  { id: "brand", name: "Brand", dark: ["#8db4ff", "#7ccbf2"], light: ["#2563eb", "#0e7fb8"] },
];

/**
 * Put the palette, scheme and warning state on the document root; styles.css maps them onto the
 * semantic tokens (no inline var overrides — the family architecture from Music/Health). Only the
 * condition-driven sky stays inline: --hero-top/--hero-bottom via applyBackdrop below.
 */
export function applyPalette(dark: boolean, warning: boolean, bold = false, palette: PaletteId = "aurora"): void {
  const root = document.documentElement;
  root.dataset.scheme = dark ? "dark" : "light";
  root.dataset.palette = palette;
  // Mobile parity: Models.kt hasActiveWarning — only a WARNING-level alert flips Today red; the
  // stylesheet repaints through its :root[data-warning][data-scheme=…] blocks.
  if (warning) root.dataset.warning = ""; else delete root.dataset.warning;
  // Settings › Bold text, like the Music/Health web apps and a phone’s own accessibility setting.
  if (bold) root.dataset.bold = ""; else delete root.dataset.bold;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0B1220" : "#F5F7FB");
}

export function resolveDark(mode: ThemeMode): boolean {
  if (mode !== "system") return mode === "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const hexToRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbToHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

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
