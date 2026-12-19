// Water helpers: the mobile core/.../water/Tides.kt interpolation and the derived bits the
// rivers/tides glance cards show (next event, rising or falling, countdown, gauge trend).

import type { RiverGage, TideEvent, TidesResponse } from "./types";

export interface TideNow {
  heightM: number | null;
  rising: boolean;
  next: TideEvent;
  following: TideEvent | null;
}

/** Tides.heightAt: half-cosine between turning points ("rule of twelfths"). */
export function tideHeightAt(events: TideEvent[], tMs: number): number | null {
  const sorted = [...events].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const after = sorted.findIndex((e) => Date.parse(e.t) >= tMs);
  if (after < 0) return null;
  const b = sorted[after];
  const bMs = Date.parse(b.t);
  if (bMs === tMs) return b.heightM;
  const a = sorted[after - 1];
  if (!a) return null;
  const aMs = Date.parse(a.t);
  const span = (bMs - aMs) / 1000;
  if (span <= 0) return b.heightM;
  const f = (tMs - aMs) / 1000 / span;
  return a.heightM + ((b.heightM - a.heightM) * (1 - Math.cos(Math.PI * f))) / 2;
}

/** Tides.now: where the tide stands at [nowMs], or null when predictions don't reach past it. */
export function tideNow(tides: TidesResponse | null, nowMs: number): TideNow | null {
  if (!tides || tides.events.length === 0) return null;
  const sorted = [...tides.events].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const nextIndex = sorted.findIndex((e) => Date.parse(e.t) > nowMs);
  if (nextIndex < 0) return null;
  const next = sorted[nextIndex];
  return { heightM: tideHeightAt(sorted, nowMs), rising: next.type === "high", next, following: sorted[nextIndex + 1] ?? null };
}

/** Water.kt RiverGauge.rising: the mobile threshold is half a foot in six hours. */
export const gageRising = (gage: RiverGage): boolean => (gage.stageChange6hM ?? 0) >= 0.1524;

export const nearestGage = (rivers: { gages: RiverGage[] } | null): RiverGage | null => rivers?.gages[0] ?? null;

/** Nearest measured water temperature, preferring the river gauge like WaterReport.waterTempC. */
export function nearbyWaterTempC(rivers: { gages: RiverGage[] } | null, tides: TidesResponse | null): number | null {
  return nearestGage(rivers)?.waterTempC ?? tides?.waterTempC ?? null;
}
