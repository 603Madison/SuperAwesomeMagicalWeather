import { useEffect, useState } from "react";
import type { TidesResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { tideNow } from "../../lib/water";
import { countdown, smart } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/**
 * Tides glance card from /api/tides: which way the water is going and the next high/low with a
 * live countdown (TideSection.kt headline, "Rising · high at 2:31 PM"), the following four events
 * with heights, water temperature, and the station line — "Not for navigation", like the mobile
 * footer says.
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
  const upcoming = [...tides.events].sort((a, b) => Date.parse(a.t) - Date.parse(b.t)).filter((e) => Date.parse(e.t) > nowMs).slice(0, 4);
  return (
    <WeatherCard title="Tides">
      {state ? (
        <>
          <p className="tide-state">
            <strong>{state.rising ? "Rising" : "Falling"}</strong> ·{" "}
            {state.next.type === "high" ? "high" : "low"} at {smart(state.next.t, timeZone)}
            <span className="muted"> in {countdown(Date.parse(state.next.t) - nowMs)}</span>
          </p>
          <p className="muted">
            {[
              state.heightM != null ? `About ${f.height(state.heightM)} now` : null,
              `${state.next.type} ${f.height(state.next.heightM)}`,
              state.following ? `then ${state.following.type} ${smart(state.following.t, timeZone)}` : null,
            ].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase())}
          </p>
        </>
      ) : (
        <p className="muted">No tide predictions for the next few hours.</p>
      )}
      <ul className="tide-list">
        {upcoming.map((e) => (
          <li key={`${e.t}-${e.type}`}>
            <span>{e.type === "high" ? "High" : "Low"}</span>
            <span className="muted">{smart(e.t, timeZone)}</span>
            <b>{f.height(e.heightM)}</b>
          </li>
        ))}
      </ul>
      <p className="fineprint muted">
        NOAA predictions for {tides.station.name}, {f.distance(tides.station.distanceKm)} away
        {tides.waterTempC != null ? ` · water ${f.temperature(tides.waterTempC)}` : ""}. Not for navigation.
      </p>
    </WeatherCard>
  );
}
