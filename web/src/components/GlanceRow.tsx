import { Flower2, Sunrise, Sunset, Sun, Wind } from "lucide-react";
import { clock, wallMinutes } from "../lib/time";
import { aqiCategory, aqiColor, pollenCategory, pollenColor, uvColor } from "../lib/theme";

interface GlanceRowProps {
  aqi: number | null;
  uvNow: number | null;
  uvPeak: number | null;
  /** Today's sunrise/sunset wall strings from the daily period; chip mirrors sunChipLabel. */
  sunrise: string | null;
  sunset: string | null;
  /** Minutes since local midnight at the place, to decide which sun event to name. */
  nowMinutes: number;
  /** Today's worst pollen index (0–5); the GlanceRow.kt chip appears only when one exists. */
  pollenIndex?: number | null;
}

/** A desktop nicety the phone list has no use for: a chip jumps to the card that explains it. */
function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * "At a glance" chips under the hero (the mobile ui/home/GlanceRow.kt): air quality, UV, pollen
 * and the sun, shown small until one of them matters — each one an icon, a fixed height, and a
 * smooth scroll to its card on the rail.
 */
export function GlanceRow({ aqi, uvNow, uvPeak, sunrise, sunset, nowMinutes, pollenIndex }: GlanceRowProps) {
  const beforeSunrise = sunrise != null && nowMinutes < wallMinutes(sunrise);
  const beforeSunset = sunset != null && nowMinutes < wallMinutes(sunset);
  const sunLabel = beforeSunrise ? `Sunrise ${clock(sunrise!)}` : beforeSunset ? `Sunset ${clock(sunset!)}` : sunrise ? `Sunrise tomorrow ${clock(sunrise)}` : null;
  return (
    <div className="glance-row" role="list">
      {aqi != null && (
        <button type="button" className="chip chip-btn" role="listitem" onClick={() => jumpTo("glance-air")} title="Jump to Air & UV">
          <Wind size={14} style={{ color: aqiColor(aqi) }} aria-hidden="true" />
          {`AQI ${aqi} · ${aqiCategory(aqi)}`}
        </button>
      )}
      {uvNow != null && uvPeak != null && (
        <button type="button" className="chip chip-btn" role="listitem" onClick={() => jumpTo("glance-air")} title="Jump to Air & UV">
          <Sun size={14} style={{ color: uvColor(uvPeak) }} aria-hidden="true" />
          {`UV ${Math.round(uvNow)} · peak ${Math.round(uvPeak)}`}
        </button>
      )}
      {pollenIndex != null && (
        <button type="button" className="chip chip-btn" role="listitem" onClick={() => jumpTo("glance-pollen")} title="Jump to Pollen">
          <Flower2 size={14} style={{ color: pollenColor(pollenIndex) }} aria-hidden="true" />
          {`Pollen ${pollenCategory(pollenIndex).toLowerCase()}`}
        </button>
      )}
      {sunLabel && (
        <button type="button" className="chip chip-btn" role="listitem" onClick={() => jumpTo("glance-sun")} title="Jump to Sun">
          {beforeSunrise || !beforeSunset ? <Sunrise size={14} style={{ color: "var(--tertiary)" }} aria-hidden="true" /> : <Sunset size={14} style={{ color: "var(--tertiary)" }} aria-hidden="true" />}
          {sunLabel}
        </button>
      )}
    </div>
  );
}
