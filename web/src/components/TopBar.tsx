import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CloudOff, Menu, Moon, RefreshCw, Sun, TriangleAlert } from "lucide-react";
import { useDegraded, useIsDark, useSettings, useWeather } from "../lib/state";
import { ago } from "../lib/time";

/**
 * The bar over the content: where and when, plus the desktop controls the phone hides in
 * Settings — units and theme are one click away, and the alert count jumps to the Alerts route.
 * (The mobile top bar's place dropdown is replaced by the rail's place list.)
 */
export function TopBar({ onToggleRail }: { onToggleRail: () => void }) {
  const home = useSettings((s) => (s.places.find((p) => p.nickname === s.active) ?? s.places[0] ?? null));
  const units = useSettings((s) => s.units);
  const setUnits = useSettings((s) => s.setUnits);
  const setTheme = useSettings((s) => s.setTheme);
  const placeInfo = useWeather((s) => s.place);
  const loading = useWeather((s) => s.loading);
  const error = useWeather((s) => s.error);
  const degraded = useDegraded();
  const refresh = useWeather((s) => s.refresh);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const alertCount = useWeather((s) => s.alerts.length);
  const alertsFailed = useWeather((s) => s.failedSlices.includes("alerts"));
  const isDark = useIsDark();

  // A quiet per-minute tick so "Updated 4 min ago" and the place's clock stay honest.
  const [, setMinute] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const zone = placeInfo?.timeZone ?? null;
  const clockLabel = (() => {
    try {
      return new Intl.DateTimeFormat(undefined, { timeZone: zone ?? undefined, hour: "numeric", minute: "2-digit" }).format(new Date());
    } catch {
      return new Date().toLocaleTimeString();
    }
  })();
  const themeLabel = isDark ? "Switch to light theme" : "Switch to dark theme";

  return (
    <header className="top-bar">
      <button type="button" className="icon-button rail-toggle" aria-label="Toggle sidebar" onClick={onToggleRail}>
        <Menu size={19} />
      </button>
      <div className="top-place">
        <h1>{home?.nickname ?? "SuperAwesomeMagicalWeather"}</h1>
        {home && (
          <p className="top-meta">
            {zone && <span>{clockLabel}</span>}
            {fetchedAt != null && (
              <span className={error ? "error-text" : undefined}>{error ? "Refresh failed · " : ""}Updated {ago(fetchedAt)}</span>
            )}
            {/* A hiccup in any single endpoint is a whisper, not an alarm: amber, polite, gone on
                the next good pass (the silent retry runs whether or not anyone watches). */}
            {degraded && (
              <span className="slow-pill" role="status" aria-live="polite">
                <CloudOff size={13} aria-hidden="true" /> Some services are slow · retrying automatically
              </span>
            )}
          </p>
        )}
      </div>
      <div className="top-actions">
        {home && (
          <button
            type="button"
            className="icon-button"
            aria-label="Refresh weather (R)"
            title="Refresh (R)"
            disabled={loading}
            onClick={() => void refresh(home.lat, home.lon)}
          >
            <RefreshCw size={18} className={loading ? "spin" : undefined} />
          </button>
        )}
        <button
          type="button"
          className="unit-pill"
          aria-label={`Units: currently ${units === "us" ? "US" : "metric"}. Switch.`}
          onClick={() => setUnits(units === "us" ? "metric" : "us")}
        >
          <span className={units === "us" ? "on" : "off"}>°F</span>
          <span className={units === "metric" ? "on" : "off"}>°C</span>
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={themeLabel}
          title={themeLabel}
          onClick={() => setTheme(isDark ? "light" : "dark")}
        >
          {isDark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        {/* An unanswered alert check shows "?" — an empty badge would read as "no alerts". */}
        <Link
          to="/alerts"
          className={`alert-count ${alertCount > 0 || alertsFailed ? "shown" : ""}`}
          aria-label={alertsFailed ? "Couldn't check alerts right now" : `${alertCount} active alerts`}
          title={alertsFailed ? "Couldn't check alerts right now" : undefined}
        >
          <TriangleAlert size={16} aria-hidden="true" />
          {alertsFailed && alertCount === 0 ? "?" : alertCount > 0 ? alertCount : ""}
        </Link>
      </div>
    </header>
  );
}
