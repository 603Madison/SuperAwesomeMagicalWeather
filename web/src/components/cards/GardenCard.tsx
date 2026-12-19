import type { DayPeriod, HistoryResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { gardenReport } from "../../lib/garden";
import { dayName, todayDateInZone } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/**
 * Garden glance card from lib/garden.ts (Garden.kt's frostNights and GDD rules): frost nights in
 * the coming week, the next freeze, whether the growing season has begun, and degree-day
 * accumulation. Mobile leans on 30 years of NOAA climatology for frost dates, which the web
 * server doesn't proxy — the approximation and its caveat are commented in the lib.
 */
export function GardenCard({ daily, history, f, timeZone }: {
  daily: DayPeriod[];
  history: HistoryResponse | null;
  f: Formatter;
  timeZone: string | null;
}) {
  const report = gardenReport(daily, history, timeZone);
  if (!report) return null;
  const today = todayDateInZone(timeZone);
  const hasData = report.frostNights.length > 0 || report.growingSeasonOn || report.gddBase50 != null || report.lastObservedFreeze != null;
  if (!hasData) return null;
  return (
    <WeatherCard title="Garden">
      {report.frostNights.length > 0 ? (
        <>
          <p className="garden-frost">
            {report.frostNights[0].freeze ? "Next freeze" : "Next frost"}: {dayName(report.frostNights[0].date, today)}, low {f.temperature(report.frostNights[0].lowC)}
          </p>
          <p className="muted">
            {report.frostNights.slice(0, 7).map((n) => `${dayName(n.date, today)} ${f.temperature(n.lowC)}`).join(" · ")}
          </p>
        </>
      ) : (
        <p className="garden-frost">No frost in the coming week</p>
      )}
      {report.growingSeasonOn && (
        <p className="muted">
          {report.lastObservedFreeze
            ? `Growing season under way since about ${dayName(report.lastObservedFreeze, today)}`
            : "Growing season under way"}
        </p>
      )}
      {report.gddBase50 != null && (
        <p>
          <b>{Math.round(report.gddBase50)}</b> <span className="muted">GDD (base 50 °F) since March 1</span>
        </p>
      )}
      <p className="fineprint muted">
        From the forecast and {history ? `the last ${Math.min(history.days.length, 60)} observed days (NOAA ACIS)` : "the forecast"}.
        {" "}Frost nights are lows at or under 34 °F.
      </p>
    </WeatherCard>
  );
}

/** The card only appears roughly in season; this mirrors that gate for the Outlook grouping. */
export function gardenVisible(timeZone: string | null): boolean {
  const month = Number(todayDateInZone(timeZone).slice(5, 7));
  return month >= 3 && month <= 11;
}
