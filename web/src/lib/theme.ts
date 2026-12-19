import type { Condition, WeatherAlertItem } from "./types";
import { alertCategory } from "./api";

export type ThemeMode = "system" | "light" | "dark";

/** The mobile app's ui/.../BrandColors.kt, light and dark, as CSS custom properties. */
const LIGHT: Record<string, string> = {
  "--primary": "#2563EB", "--on-primary": "#ffffff",
  "--primary-container": "#DCE6FF", "--on-primary-container": "#0B2A6B",
  "--secondary": "#0E7FB8", "--on-secondary": "#ffffff",
  "--secondary-container": "#D5EEFB", "--on-secondary-container": "#07344C",
  "--tertiary": "#B45309", "--on-tertiary": "#ffffff",
  "--tertiary-container": "#FFE6C7", "--on-tertiary-container": "#4A2304",
  "--background": "#F5F7FB", "--on-background": "#111827",
  "--surface": "#F5F7FB", "--on-surface": "#111827",
  "--surface-variant": "#E4E9F2", "--on-surface-variant": "#4B5565",
  "--container-lowest": "#FFFFFF", "--container-low": "#FBFCFE", "--container": "#FFFFFF",
  "--container-high": "#EEF2F8", "--container-highest": "#E6EBF3",
  "--outline": "#B8C1CF", "--outline-variant": "#DDE3EC",
  "--error": "#C62828", "--on-error": "#ffffff",
};

const DARK: Record<string, string> = {
  "--primary": "#8DB4FF", "--on-primary": "#0A1E4A",
  "--primary-container": "#1D3B85", "--on-primary-container": "#DCE6FF",
  "--secondary": "#7CCBF2", "--on-secondary": "#00344D",
  "--secondary-container": "#0D4A6B", "--on-secondary-container": "#D5EEFB",
  "--tertiary": "#FFB86B", "--on-tertiary": "#4A2304",
  "--tertiary-container": "#6B3A0C", "--on-tertiary-container": "#FFE6C7",
  "--background": "#0B1220", "--on-background": "#E5E9F0",
  "--surface": "#0B1220", "--on-surface": "#E5E9F0",
  "--surface-variant": "#1E293B", "--on-surface-variant": "#A9B4C6",
  "--container-lowest": "#070C16", "--container-low": "#0F1828", "--container": "#131D30",
  "--container-high": "#1A2539", "--container-highest": "#223047",
  "--outline": "#3B4A63", "--outline-variant": "#263349",
  "--error": "#FF8A80", "--on-error": "#5C0000",
};

/** The mobile app's shared/.../ui/theme/Theme.kt WarningTheme: Today goes red while a warning is out. */
const WARNING_LIGHT: Record<string, string> = {
  "--primary": "#C62828", "--on-primary": "#ffffff",
  "--primary-container": "#FFDAD6", "--on-primary-container": "#410002",
  "--secondary-container": "#FFE3E0", "--on-secondary-container": "#5C0F0F",
  "--background": "#FFF1F0", "--surface": "#FFF1F0",
  "--surface-variant": "#F9DEDC", "--on-surface-variant": "#6E4B49",
  "--container-low": "#FFF8F7", "--container": "#FFFBFA",
  "--container-high": "#FCE9E7", "--container-highest": "#F8DEDB",
  "--outline": "#E3B5B1", "--outline-variant": "#F3D3D0",
};

const WARNING_DARK: Record<string, string> = {
  "--primary": "#FF8A80", "--on-primary": "#5C0000",
  "--primary-container": "#6B1515", "--on-primary-container": "#FFDAD6",
  "--secondary-container": "#4A1515", "--on-secondary-container": "#FFDAD6",
  "--background": "#1A0B0D", "--surface": "#1A0B0D",
  "--surface-variant": "#3D1F22", "--on-surface-variant": "#E0B8B5",
  "--container-low": "#211012", "--container": "#2A1215",
  "--container-high": "#331619", "--container-highest": "#3D1B1F",
  "--outline": "#6B3A3A", "--outline-variant": "#4A2628",
};

/**
 * Paint the brand palette on the document root. Mobile parity: core/.../model/Models.kt
 * hasActiveWarning — only a WARNING-level alert (not a watch, advisory or statement) flips red.
 */
export function applyPalette(dark: boolean, warning: boolean, bold = false): void {
  const root = document.documentElement;
  root.dataset.scheme = dark ? "dark" : "light";
  // Settings › Bold text, like the Music/Health web apps and a phone's own accessibility setting.
  if (bold) root.dataset.bold = ""; else delete root.dataset.bold;
  const base = dark ? DARK : LIGHT;
  const override = warning ? (dark ? WARNING_DARK : WARNING_LIGHT) : {};
  for (const [name, value] of Object.entries({ ...base, ...override })) root.style.setProperty(name, value);
  root.style.setProperty("color-scheme", dark ? "dark" : "light");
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
