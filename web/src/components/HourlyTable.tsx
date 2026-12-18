import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { HourPeriod } from "../lib/types";
import type { Formatter } from "../lib/units";
import { hourLabel } from "../lib/time";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";

/**
 * The 36-hour table, collapsed to six rows until opened — same columns as HourlyColumn in
 * ui/home/ForecastSections.kt: time, icon, temp, feels, precip %, wind, gusts, humidity, dew, clouds.
 */
export function HourlyTable({ hourly, f }: { hourly: HourPeriod[]; f: Formatter }) {
  const [expanded, setExpanded] = useState(false);
  if (hourly.length === 0) return null;
  const rows = expanded ? hourly : hourly.slice(0, 6);
  return (
    <WeatherCard
      title="Hourly"
      action={
        <button type="button" className="text-button" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Less" : `All ${hourly.length} h`}
          {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      }
    >
      <table className="hourly">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col"><span className="sr-only">Conditions</span></th>
            <th scope="col">Temp</th>
            <th scope="col">Feels</th>
            <th scope="col">Precip</th>
            <th scope="col">Wind</th>
            <th scope="col">Gusts</th>
            <th scope="col">Hum.</th>
            <th scope="col">Dew pt</th>
            <th scope="col">Clouds</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h, i) => (
            <tr key={h.start}>
              <th scope="row">{i === 0 ? "Now" : hourLabel(h.start)}</th>
              <td>
                <WeatherIcon condition={h.icon} size={24} label={`${h.text ?? h.condition ?? ""} ${hourLabel(h.start)}`} />
              </td>
              <td className="strong">{f.temperature(h.temperatureC)}</td>
              <td>{f.temperature(h.feelsLikeC)}</td>
              <td className={h.precipProb != null && h.precipProb >= 50 ? "wet" : undefined}>
                {h.precipProb != null ? `${h.precipProb}%` : "·"}
              </td>
              <td>
                {h.windSpeedKph != null ? (
                  <span className="wind-cell" title={h.windDirection != null ? `From ${Math.round(h.windDirection)}°` : undefined}>
                    <WindArrow dir={h.windDirection} /> {f.windNumber(h.windSpeedKph)}
                  </span>
                ) : "·"}
              </td>
              <td>{h.windGustKph != null ? f.windNumber(h.windGustKph) : "·"}</td>
              <td>{h.humidity != null ? Math.round(h.humidity * 100) + "%" : "·"}</td>
              <td>{f.temperature(h.dewpointC)}</td>
              <td>{h.skyCover != null ? Math.round(h.skyCover * 100) + "%" : "·"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </WeatherCard>
  );
}

/** The direction the wind blows toward (NWS reports where it comes from). */
function WindArrow({ dir }: { dir: number | null | undefined }) {
  if (dir == null) return null;
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" style={{ transform: `rotate(${dir + 180}deg)` }}>
      <path d="M6 1 L6 11 M6 1 L3 4 M6 1 L9 4" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
}
