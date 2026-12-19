import type { HourPeriod } from "../lib/types";
import type { Formatter } from "../lib/units";
import { hourLabel, todayDateInZone } from "../lib/time";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";

/**
 * The 36-hour table — the mobile HourlyColumn columns (ui/home/ForecastSections.kt: time, icon,
 * temp, feels, precip, wind, gusts, humidity, dew, clouds) plus thunder, since the desktop has
 * the width. Phones collapse this to six rows behind a tap; a laptop reads all 36 in a
 * scroll-locked card with a sticky header, grouped by day.
 */
export function HourlyTable({ hourly, f, timeZone }: { hourly: HourPeriod[]; f: Formatter; timeZone: string | null }) {
  if (hourly.length === 0) return null;
  const today = todayDateInZone(timeZone);
  return (
    <WeatherCard title="Next 36 hours" className="hourly-card">
      <div className="hourly-scroll">
        <table className="hourly">
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col"><span className="sr-only">Conditions</span></th>
              <th scope="col">Temp</th>
              <th scope="col">Feels</th>
              <th scope="col">Precip</th>
              <th scope="col">Thunder</th>
              <th scope="col">Wind</th>
              <th scope="col">Gusts</th>
              <th scope="col">Hum.</th>
              <th scope="col">Dew pt</th>
              <th scope="col">Clouds</th>
            </tr>
          </thead>
          <tbody>
            {hourly.map((h, i) => (
              <tr key={h.start} className={h.start.slice(0, 10) !== hourly[i - 1]?.start.slice(0, 10) && i > 0 ? "new-day" : undefined}>
                <th scope="row">
                  {i === 0 ? "Now" : hourLabel(h.start)}
                  {h.start.slice(0, 10) === today && i === 0 && <span className="muted"> · today</span>}
                </th>
                <td>
                  <WeatherIcon condition={h.icon} size={24} label={`${h.text ?? h.condition ?? ""} ${hourLabel(h.start)}`} />
                </td>
                <td className="strong">{f.temperature(h.temperatureC)}</td>
                <td>{f.temperature(h.feelsLikeC)}</td>
                <td className={h.precipProb != null && h.precipProb >= 50 ? "wet" : undefined}>
                  {h.precipProb != null ? `${h.precipProb}%` : "·"}
                  {h.precipMm != null && h.precipMm >= 0.2 && <span className="muted"> {f.precipitation(h.precipMm)}</span>}
                </td>
                <td>{h.thunderProb != null && h.thunderProb >= 10 ? `${h.thunderProb}%` : "·"}</td>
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
      </div>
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
