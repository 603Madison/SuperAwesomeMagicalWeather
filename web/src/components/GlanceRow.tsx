import { clock, wallMinutes } from "../lib/time";
import { aqiCategory, aqiColor, pollenCategory, pollenColor, uvColor } from "../lib/theme";

interface GlanceRowProps {
  aqi: number | null;
  uvNow: number | null;
  uvPeak: number | null;
  /** Today's sunrise/sunset wall strings from the daily period; chip mirrors sunChipLabel. */
  sunrise: string | null;
  sunset: string | null;
  /** Minutes since midnight at the place, to decide which sun event to name. */
  nowMinutes: number;
  /** Today's worst pollen index (0–5); the GlanceRow.kt chip appears only when one exists. */
  pollenIndex?: number | null;
}

/**
 * "At a glance" chips under the hero (the mobile ui/home/GlanceRow.kt): air quality, UV, pollen
 * and the sun, shown small until one of them matters.
 */
export function GlanceRow({ aqi, uvNow, uvPeak, sunrise, sunset, nowMinutes, pollenIndex }: GlanceRowProps) {
  const tomorrow = sunrise ? `Sunrise tomorrow ${clock(sunrise)}` : null;
  const sunLabel =
    sunrise && nowMinutes < wallMinutes(sunrise) ? `Sunrise ${clock(sunrise)}` :
    sunset && nowMinutes < wallMinutes(sunset) ? `Sunset ${clock(sunset)}` :
    tomorrow;
  return (
    <div className="glance-row" role="list">
      {aqi != null && (
        <span className="chip" role="listitem">
          <i className="chip-dot" style={{ backgroundColor: aqiColor(aqi) }} aria-hidden="true" />
          {`AQI ${aqi} · ${aqiCategory(aqi)}`}
        </span>
      )}
      {uvNow != null && uvPeak != null && (
        <span className="chip" role="listitem">
          <i className="chip-dot" style={{ backgroundColor: uvColor(uvPeak) }} aria-hidden="true" />
          {`UV ${Math.round(uvNow)} · peak ${Math.round(uvPeak)}`}
        </span>
      )}
      {pollenIndex != null && (
        <span className="chip" role="listitem">
          <i className="chip-dot" style={{ backgroundColor: pollenColor(pollenIndex) }} aria-hidden="true" />
          {`Pollen ${pollenCategory(pollenIndex).toLowerCase()}`}
        </span>
      )}
      {sunLabel && (
        <span className="chip" role="listitem">
          <i className="chip-dot sun" aria-hidden="true" />
          {sunLabel}
        </span>
      )}
    </div>
  );
}
