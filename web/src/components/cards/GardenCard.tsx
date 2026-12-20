import type { DayPeriod, HistoryResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { gardenReport } from "../../lib/garden";
import { dayName, todayDateInZone } from "../../lib/time";
import { Snowflake } from "lucide-react";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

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
    <WeatherCard title="Garden" action={<StaleNote slice="history" />}>
      <div className="garden-top">
        <span className={`garden-chip ${report.frostNights.length > 0 ? "frost" : ""}`}>
          <Snowflake size={14} aria-hidden="true" />
          {report.frostNights.length > 0
            ? `Next ${report.frostNights[0].freeze ? "freeze" : "frost"}: ${dayName(report.frostNights[0].date, today)} · ${f.temperature(report.frostNights[0].lowC)}`
            : "No frost in the coming week"}
        </span>
        {report.gddBase50 != null && (
          <p className="garden-gdd" title="Growing degree days (base 50 °F), accumulated since March 1">
            <b>{Math.round(report.gddBase50)}</b><span>GDD · base 50 °F since Mar 1</span>
          </p>
        )}
      </div>
      {report.frostNights.length > 0 && (
        <p className="muted">
          {report.frostNights.slice(0, 7).map((n) => `${dayName(n.date, today)} ${f.temperature(n.lowC)}`).join(" · ")}
        </p>
      )}
      {report.growingSeasonOn && (
        <p className="muted">
          {report.lastObservedFreeze
            ? `Growing season under way since about ${dayName(report.lastObservedFreeze, today)}`
            : "Growing season under way"}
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
