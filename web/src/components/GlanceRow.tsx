import { clock, wallMinutes } from "../lib/time";
import { aqiCategory, aqiColor, uvColor } from "../lib/theme";

interface GlanceRowProps {
  aqi: number | null;
  uvNow: number | null;
  uvPeak: number | null;
  /** Today's sunrise/sunset wall strings from the daily period; chip mirrors sunChipLabel. */
  sunrise: string | null;
  sunset: string | null;
  /** Minutes since midnight at the place, to decide which sun event to name. */
  nowMinutes: number;
}

/**
 * "At a glance" chips under the hero (ui/home/GlanceRow.kt): air quality, UV and the sun,
 * shown small until one of them matters.
 */
export function GlanceRow({ aqi, uvNow, uvPeak, sunrise, sunset, nowMinutes }: GlanceRowProps) {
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
      {sunLabel && (
        <span className="chip" role="listitem">
          <i className="chip-dot sun" aria-hidden="true" />
          {sunLabel}
        </span>
      )}
    </div>
  );
}
