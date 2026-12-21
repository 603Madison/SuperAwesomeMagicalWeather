import type { DayPeriod, HourPeriod } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { stormTotals, showIce, showRain, showSnow } from "../../lib/storm";
import { WeatherCard } from "../WeatherCard";

/**
 * The "Storm totals" glance card: 24/48/72 h rain, snow and ice sums with the max gust from
 * /api/forecast — the web's cumulative take on the mobile ui/home/ExtraSections.kt StormSection
 * (see lib/storm.ts for why cumulative windows instead of the Kotlin's single-storm grouping).
 * Hidden while nothing accumulates, like the mobile card hiding below its thresholds.
 */
export function StormTotalsCard({ hourly, daily, f, timeZone }: {
  hourly: HourPeriod[];
  daily: DayPeriod[];
  f: Formatter;
  timeZone: string | null;
}) {
  const totals = stormTotals(hourly, daily, timeZone);
  if (!totals || !totals.anyPrecip) return null;
  return (
    <WeatherCard title="Storm totals">
      <table className="storm-table">
        <thead>
          <tr>
            <th scope="col">Window</th>
            <th scope="col">Rain</th>
            <th scope="col">Snow</th>
            {/* The Ice column rides the ≥340px rail (styles.css .col-ice): at 320px the four
                remaining columns fit without crushing; five of them did not. */}
            <th scope="col" className="col-ice">Ice</th>
            <th scope="col">Max gust</th>
          </tr>
        </thead>
        <tbody>
          {totals.windows.map((w) => (
            <tr key={w.label}>
              <th scope="row">{w.label}</th>
              <td className={showRain(w.rainMm) ? "wet" : "muted"}>{showRain(w.rainMm) ? f.precipitation(w.rainMm) : "—"}</td>
              <td className={showSnow(w.snowCm) ? "wet" : "muted"}>{showSnow(w.snowCm) ? f.snow(w.snowCm) : "—"}</td>
              <td className={`col-ice ${showIce(w.iceMm) ? "wet" : "muted"}`}>{showIce(w.iceMm) ? f.precipitation(w.iceMm) : "—"}</td>
              <td className="muted">{w.gustKph != null ? f.windSpeed(w.gustKph) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fineprint muted">Totals from the NWS forecast; they change as the storm nears.</p>
    </WeatherCard>
  );
}
