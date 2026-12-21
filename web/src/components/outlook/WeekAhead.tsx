import { useMemo } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod, WeatherAlertItem } from "../../lib/types";
import { dayHazards, OUTAGE_COLORS, OUTAGE_LABELS, levelRank } from "../../lib/hazards";
import { weekday } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/**
 * The Outlook Home band's "Week ahead" card: seven day-columns with the ported outage score as
 * a bar (level color, height by score — mobile shows the same rating as a colored bolt on the
 * day rows) plus one icon per other active tracker: a drop for frozen-pipe risk, a flake for
 * morning frost/black ice. Nothing to flag across the whole week → no card (the rail's habit).
 */
export function WeekAhead({ daily, hourly, alerts, history, timeZone }: {
  daily: DayPeriod[];
  hourly: HourPeriod[];
  alerts: WeatherAlertItem[];
  history: HistoryResponse | null;
  timeZone: string | null;
}) {
  const days = daily.slice(0, 7);
  const hazards = useMemo(
    () => days.map((d) => dayHazards(d, daily, hourly, alerts, history, timeZone)),
    [days, daily, hourly, alerts, history, timeZone],
  );
  const anyRisk = hazards.some((h) => h.outage.hasRisk || h.pipes != null || h.ice != null);
  if (days.length === 0 || !anyRisk) return null;

  return (
    <WeatherCard title="Week ahead" className="week-ahead-card">
      <div className="week-ahead">
        {days.map((d, i) => {
          const hz = hazards[i];
          const level = hz.outage.level;
          const showBar = hz.outage.hasRisk && hz.outage.score > 0;
          return (
            <div key={d.date} className="wa-col" title={
              [
                `${weekday(d.date)}: outage risk ${OUTAGE_LABELS[level]} (${hz.outage.score})`,
                hz.pipes ? `frozen pipes ${OUTAGE_LABELS[hz.pipes.level]}` : null,
                hz.ice ? `morning ${hz.ice.blackIce ?? ""}${hz.ice.frost ? (hz.ice.blackIce ? " + frost" : "frost") : ""}` : null,
              ].filter(Boolean).join(" · ")
            }>
              <span className="wa-name">{weekday(d.date)}</span>
              <span className="wa-track">
                {showBar && (
                  <i className="wa-bar" style={{
                    height: `${Math.max(hz.outage.score, 6)}%`,
                    background: OUTAGE_COLORS[level],
                  }} />
                )}
              </span>
              <span className="wa-score" style={{ color: hz.outage.hasRisk ? OUTAGE_COLORS[level] : "transparent" }}>
                {hz.outage.hasRisk ? hz.outage.score : "·"}
              </span>
              <span className="wa-icons">
                {hz.pipes && levelRank[hz.pipes.level] >= levelRank.ELEVATED && <WaDrop color={OUTAGE_COLORS[hz.pipes.level]} />}
                {hz.ice && <WaFlake color={hz.ice.blackIce ? "#8FB6E8" : "#7F9CC0"} title={hz.ice.blackIce ? "frost or black ice" : "frost"} />}
              </span>
            </div>
          );
        })}
      </div>
      <p className="fineprint muted">
        Bar: power-outage risk (height = score, color = level) · drop: frozen pipes · flake: morning
        frost or black ice. Open any day under “7 days” for the prep steps.
      </p>
    </WeatherCard>
  );
}

function WaDrop({ color }: { color: string }) {
  return (
    <svg width="11" height="12" viewBox="0 0 13 14" aria-hidden="true">
      <path fill={color} d="M6.5 0C4.2 3.4 1.5 6.4 1.8 9.4c.3 3 2 4.9 4.7 4.9s4.4-1.9 4.7-4.9C11.5 6.4 8.8 3.4 6.5 0Z" />
    </svg>
  );
}

function WaFlake({ color, title }: { color: string; title: string }) {
  const arms = Array.from({ length: 6 }, (_, i) => {
    const a = ((90 + i * 60) * Math.PI) / 180;
    return <line key={i} x1={6} y1={6} x2={6 + 5 * Math.cos(a)} y2={6 - 5 * Math.sin(a)} stroke={color} strokeWidth="1.5" strokeLinecap="round" />;
  });
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-label={title}>{arms}</svg>;
}
