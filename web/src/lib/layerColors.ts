// Per-variable color ramps for the Radar page's windy-style layers (docs /api/field).
// The style mirrors the dBZ legend's card (Radar.tsx DBZ stops + styles.css .dbz-card): a fixed,
// ABSOLUTE metric scale (not normalized to the fetched field) so a 40 km/h wind reads the same
// color everywhere, and the legend can show exactly the colors the canvas uses.
//
// Two ramp shapes:
//  • color ramps (wind/gusts/temp/pressure): hue carries the value; a common FIELD_ALPHA wash.
//  • alpha ramps (rh/clouds): one low-saturation hue, ALPHA carries the value — those fields are
//    context, not the story, and a translucent grey-blue wash never fights the dBZ palette.

import { cToF, hpaToInHg, kphToMph, type Formatter } from "./units";
import type { FieldVar } from "./types";

/** [metric value, hex color, alpha 0..1]. Lerp between consecutive stops; clamp outside. */
export type RampStop = [number, string, number];

/** The dBZ card wash (Radar.tsx radarAlpha) is ~0.75–1; the field sits UNDER the reflectivity,
 * so it stays a touch lighter — 0.75 keeps the basemap legible and never veils storm cores. */
const FIELD_ALPHA = 0.75;

/** Label + legend domain per layer (the label list the task's menu fixes: None/Wind/Gusts/...). */
export const FIELD_META: Record<FieldVar, { label: string; domain: [number, number] }> = {
  wind: { label: "Wind", domain: [0, 70] },
  gusts: { label: "Gusts", domain: [0, 90] },
  temp: { label: "Temperature", domain: [-35, 40] },
  rh: { label: "Humidity", domain: [0, 100] },
  pressure: { label: "Pressure", domain: [975, 1050] },
  clouds: { label: "Clouds", domain: [0, 100] },
};

export const FIELD_RAMPS: Record<FieldVar, RampStop[]> = {
  // Wind (km/h), calm teal→green→yellow→orange→red→magenta. WHY these stops: the teal floor
  // (#12a5a5) is mid-luminance, so it survives both the dark inverted basemap (where pale colors
  // wash out) and the light USGS topo (where pale colors vanish into the paper); green→red is the
  // universal severity ladder people already read off the dBZ card; magenta caps the extreme band
  // deliberately — pure red is taken by "heavy rain" on radar, and the hue jump says "this is the
  // FIELD, not the reflectivity" wherever the two overlap. Stops land near Beaufort transitions:
  // 10 ≈ breeze, 22 ≈ moderate, 35 ≈ fresh/strong, 50 ≈ gale, 66 ≈ storm.
  wind: [
    [0, "#12a5a5", FIELD_ALPHA], [10, "#2eb871", FIELD_ALPHA], [22, "#d9c93c", FIELD_ALPHA],
    [35, "#ef8f3b", FIELD_ALPHA], [50, "#e0413f", FIELD_ALPHA], [66, "#cf45d4", FIELD_ALPHA],
  ],
  // Gusts: the wind ladder shifted ~1.4× hotter — gusts always exceed the sustained field, and a
  // 30 km/h gust is already notable while 30 km/h sustained is routine. The 70 km/h magenta cap
  // marks severe-wind warning territory in the phone's OutageEstimator.
  gusts: [
    [0, "#2eb871", FIELD_ALPHA], [14, "#d9c93c", FIELD_ALPHA], [30, "#ef8f3b", FIELD_ALPHA],
    [48, "#e0413f", FIELD_ALPHA], [70, "#cf45d4", FIELD_ALPHA],
  ],
  // Temperature (°C): the phone's own Themes.kt TEMPERATURE_STOPS converted from °F — icy blue at
  // the floor, teal through freezing (the 32 °F stop's teal, where the app's temperature theme
  // already turns), gold→orange→red warm. WHY reuse it: under Settings › Theme "Temperature" the
  // whole app UI uses this exact ladder, so the map agrees with the chrome around it.
  temp: [
    [-30, "#5b5bd6", FIELD_ALPHA], [-15, "#2e7fd9", FIELD_ALPHA], [-1, "#1fa2b8", FIELD_ALPHA],
    [10, "#3fae5f", FIELD_ALPHA], [18, "#c9b23a", FIELD_ALPHA], [27, "#e07b2a", FIELD_ALPHA],
    [36, "#d23b3b", FIELD_ALPHA],
  ],
  // Relative humidity (%): grey-blue ALPHA ramp. WHY: RH is a nearly flat field at coarse
  // resolution — a hue ladder would invent banding; letting wetness deepen one quiet slate-blue
  // wash reads as "air moisture" without competing with the dBZ palette above it.
  rh: [
    [0, "#7f96c9", 0.06], [55, "#6f8cc4", 0.45], [100, "#5b7fc4", 0.8],
  ],
  // Cloud cover (%): the same alpha-ramp idea one notch paler and cooler — clouds are white-grey
  // in every satellite/basemap the layer rides on, so the wash blends with overcast pixels instead
  // of doubling them into mud.
  clouds: [
    [0, "#a7bad6", 0.04], [50, "#94aecf", 0.4], [100, "#7f9cc6", 0.72],
  ],
  // Pressure (hPa): DIVERGING violet↔orange around 1013 (standard atmosphere) with a neutral
  // slate at the center and low alpha there — WHY: on pressure only the departure from normal
  // matters (lows spin storms, highs settle air), so the center must nearly disappear and each
  // wing carry its own hue; violet for lows (the phone's cold/low accents) vs orange for highs,
  // with alpha growing with |Δ| so gentle gradients stay background and deep lows/highs pop.
  pressure: [
    [975, "#7d3fd6", 0.82], [995, "#b3a0f0", 0.45], [1013, "#98a1b3", 0.16],
    [1030, "#f0c285", 0.5], [1050, "#e0761f", 0.85],
  ],
};

const hexRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/**
 * The ramp color for a metric value: [r, g, b, a] with a in 0..1. Linear between stops, clamped
 * beyond the ends (a 90 km/h wind is still "extreme magenta", not off-scale).
 */
export function colorFor(variable: FieldVar, value: number): [number, number, number, number] {
  const stops = FIELD_RAMPS[variable];
  if (value <= stops[0][0]) {
    const [r, g, b] = hexRgb(stops[0][1]);
    return [r, g, b, stops[0][2]];
  }
  const last = stops[stops.length - 1];
  if (value >= last[0]) {
    const [r, g, b] = hexRgb(last[1]);
    return [r, g, b, last[2]];
  }
  for (let i = 1; i < stops.length; i++) {
    const [v0, c0, a0] = stops[i - 1];
    const [v1, c1, a1] = stops[i];
    if (value <= v1) {
      const t = (value - v0) / (v1 - v0);
      const A = hexRgb(c0);
      const B = hexRgb(c1);
      return [
        Math.round(A[0] + (B[0] - A[0]) * t),
        Math.round(A[1] + (B[1] - A[1]) * t),
        Math.round(A[2] + (B[2] - A[2]) * t),
        a0 + (a1 - a0) * t,
      ];
    }
  }
  return [0, 0, 0, 0]; // unreachable: the clamp above covers every finite value
}

/** CSS linear-gradient across [lo, hi] of the metric scale — the legend bar and menu swatches. */
export function legendCss(variable: FieldVar, lo: number, hi: number, steps = 10): string {
  if (!(hi > lo)) hi = lo + 1;
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const v = lo + ((hi - lo) * i) / steps;
    const [r, g, b, a] = colorFor(variable, v);
    parts.push(`rgba(${r},${g},${b},${a.toFixed(3)}) ${((i / steps) * 100).toFixed(1)}%`);
  }
  return `linear-gradient(90deg, ${parts.join(", ")})`;
}

/** One representative color for a chip dot (domain midpoint). */
export function swatchFor(variable: FieldVar): string {
  const [lo, hi] = FIELD_META[variable].domain;
  const [r, g, b, a] = colorFor(variable, (lo + hi) / 2);
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

/** The legend header unit, converted like every other display value (Formatter's rule). */
export function legendUnit(formatter: Formatter, variable: FieldVar): string {
  const us = formatter.units === "us";
  switch (variable) {
    case "wind":
    case "gusts":
      return us ? "mph" : "km/h";
    case "temp":
      return us ? "°F" : "°C";
    case "pressure":
      return us ? "inHg" : "hPa";
    default:
      return "%"; // rh, clouds: unitless percentages in both systems
  }
}

/** A legend tick label: the metric field value in the viewer's units, bare (the header names it). */
export function legendTick(formatter: Formatter, variable: FieldVar, value: number): string {
  const us = formatter.units === "us";
  switch (variable) {
    case "wind":
    case "gusts":
      return String(Math.round(us ? kphToMph(value) : value));
    case "temp":
      return String(Math.round(us ? cToF(value) : value));
    case "pressure":
      return us ? hpaToInHg(value).toFixed(1) : String(Math.round(value));
    default:
      return String(Math.round(value));
  }
}
