import { useEffect, useState } from "react";
import type { TidesResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { tideHeightAt, tideNow } from "../../lib/water";
import { clock, countdown, smart } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

/**
 * Tides from /api/tides as a curve, not a list: the next ~36 h of predictions drawn as a smooth
 * half-cosine (water.ts's tideHeightAt, the mobile core Tides.kt rule) with the highs and lows
 * marked and labeled, a now line, and the next event picked out. The headline line keeps the
 * TideSection.kt wording ("Rising · high at 2:31 PM in 1 h 20 min").
 */
export function TidesCard({ tides, f, timeZone }: { tides: TidesResponse; f: Formatter; timeZone: string | null }) {
  // Re-derive "now" every 2 minutes so the countdown ticks without a data refresh.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 120_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!tides.station) return null;
  const state = tideNow(tides, nowMs);
  const sorted = [...tides.events].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  return (
    <WeatherCard title="Tides" action={<StaleNote slice="tides" />}>
      {state ? (
        <p className="tide-state">
          <strong>{state.rising ? "Rising" : "Falling"}</strong> ·{" "}
          {state.next.type === "high" ? "high" : "low"} at {smart(state.next.t, timeZone)}
          <span className="muted"> in {countdown(Date.parse(state.next.t) - nowMs)}</span>
        </p>
      ) : (
        <p className="muted">No tide predictions for the next few hours.</p>
      )}
      {sorted.length >= 2 ? (
        <TideCurve tides={tides} sorted={sorted} nowMs={nowMs} f={f} nextT={state?.next.t ?? null} />
      ) : (
        sorted[0] && <p className="muted">Next: {sorted[0].type === "high" ? "high" : "low"} {f.height(sorted[0].heightM)} at {smart(sorted[0].t, timeZone)}.</p>
      )}
      <p className="fineprint muted">
        NOAA predictions for {tides.station.name}, {f.distance(tides.station.distanceKm)} away
        {tides.waterTempC != null ? ` · water ${f.temperature(tides.waterTempC)}` : ""}. Not for navigation.
      </p>
    </WeatherCard>
  );
}

const PAD_X = [10, 290] as const;
const TOP = 14;
const BASE = 62; // plot bottom; the labels live under it

/** Smooth SVG of tideHeightAt over the prediction window, extrema labeled. */
function TideCurve({ tides, sorted, nowMs, f, nextT }: {
  tides: TidesResponse;
  sorted: TidesResponse["events"];
  nowMs: number;
  f: Formatter;
  nextT: string | null;
}) {
  const t0 = Date.parse(sorted[0].t);
  const t1 = Date.parse(sorted[sorted.length - 1].t);
  const span = Math.max(t1 - t0, 1);
  const lows = sorted.map((e) => e.heightM);
  const lo = Math.min(...lows);
  const hi = Math.max(...lows);
  const pad = Math.max((hi - lo) * 0.3, 0.2);
  const x = (ms: number) => PAD_X[0] + ((ms - t0) / span) * (PAD_X[1] - PAD_X[0]);
  const y = (m: number) => TOP + (1 - (m - lo + pad) / (hi - lo + 2 * pad)) * (BASE - TOP);
  const samples = 96;
  const pts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const ms = t0 + (span * i) / samples;
    const h = tideHeightAt(tides.events, ms) ?? 0;
    pts.push(`${x(ms).toFixed(1)},${y(h).toFixed(1)}`);
  }
  const nowIn = nowMs >= t0 && nowMs <= t1;
  const nowH = nowIn ? tideHeightAt(tides.events, nowMs) : null;
  return (
    <svg viewBox="0 0 300 92" className="tide-curve" role="img"
      aria-label={`Tide curve for the next ${Math.round(span / 3_600_000)} hours, from ${f.height(lo)} to ${f.height(hi)}`}>
      <defs>
        <linearGradient id="tide-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--secondary)" stopOpacity="0.34" />
          <stop offset="100%" stopColor="var(--secondary)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <line x1={PAD_X[0]} y1={BASE} x2={PAD_X[1]} y2={BASE} stroke="var(--outline-variant)" strokeWidth="1" />
      <polygon points={`${PAD_X[0]},${BASE} ${pts.join(" ")} ${PAD_X[1]},${BASE}`} fill="url(#tide-fill)" />
      <polyline points={pts.join(" ")} fill="none" stroke="var(--secondary)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      {nowIn && nowH != null && (
        <g aria-hidden="true">
          <line x1={x(nowMs)} y1={TOP - 6} x2={x(nowMs)} y2={BASE} stroke="var(--outline)" strokeWidth="1" strokeDasharray="2 3" />
          <circle cx={x(nowMs)} cy={y(nowH)} r="3" fill="var(--container)" stroke="var(--on-surface)" strokeWidth="1.4" />
        </g>
      )}
      {sorted.map((e) => {
        const ex = x(Date.parse(e.t));
        const ey = y(e.heightM);
        const isNext = e.t === nextT;
        const labelY = e.type === "high" ? ey - 6 : ey + 11;
        return (
          <g key={`${e.t}-${e.type}`}>
            <circle cx={ex} cy={ey} r={isNext ? 4 : 2.6} fill={isNext ? "var(--primary)" : "var(--container)"} stroke={isNext ? "var(--container)" : "var(--secondary)"} strokeWidth="1.6" />
            <text x={Math.min(Math.max(ex, 20), 280)} y={labelY} textAnchor="middle" className="tide-ht">{f.height(e.heightM)}</text>
            <text x={Math.min(Math.max(ex, 18), 282)} y={84} textAnchor="middle" className="tide-t">{clock(e.t)}</text>
          </g>
        );
      })}
      {nowIn && <text x={Math.min(Math.max(x(nowMs), 16), 284)} y={TOP - 8} textAnchor="middle" className="tide-now">now</text>}
    </svg>
  );
}
