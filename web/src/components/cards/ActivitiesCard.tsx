import { useMemo, useState } from "react";
import type { DayPeriod, HourPeriod, HistoryResponse, RiversResponse, TidesResponse, WeatherAlertItem } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { bestWindow, scoreActivities, windowText, activityContext } from "../../lib/activities";
import { nearbyWaterTempC, gageRising, nearestGage } from "../../lib/water";
import { dayName } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { ScoreRing } from "../ui";

/**
 * Outdoor outlook: the mobile OutlookSections.kt ActivitiesSection re-laid for desktop — instead
 * of a day-chip row plus one day's rows, the web shows today fully and the coming days as a
 * compact strip, so the whole week is scannable at a glance. Scores and best windows are the
 * ActivityScorer/BestWindow port in lib/activities.ts (rings: ScoreRing, wording: windowText).
 */
export function ActivitiesCard({ daily, hourly, history, rivers, tides, alerts, f, timeZone, compact = false }: {
  daily: DayPeriod[];
  hourly: HourPeriod[];
  history: HistoryResponse | null;
  rivers: RiversResponse | null;
  tides: TidesResponse | null;
  alerts: WeatherAlertItem[];
  f: Formatter;
  timeZone: string | null;
  compact?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const ctx = useMemo(() => activityContext(
    history,
    nearbyWaterTempC(rivers, tides),
    (nearestGage(rivers) != null && gageRising(nearestGage(rivers)!)),
    alerts,
  ), [history, rivers, tides, alerts]);
  const days = useMemo(() => scoreActivities(daily, hourly, ctx, f, timeZone, compact ? 1 : 7), [daily, hourly, ctx, f, timeZone, compact]);
  if (days.length === 0) return null;
  const today = days[0];

  return (
    <WeatherCard title="Outdoor outlook" className="activities-card">
      <div className="activity-day">
        <p className="activity-day-label">{dayName(today.date, today.date)}</p>
        {today.scores.map((s) => {
          const window = bestWindow(s.activity.id, hourly, today.date, timeZone);
          const key = `${today.date}-${s.activity.id}`;
          const isOpen = open === key;
          return (
            <button
              type="button"
              key={s.activity.id}
              className="activity-row"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : key)}
              title={s.tips.join(" · ") || s.band.label}
            >
              <ScoreRing score={s.score} color={s.band.color} size={40} />
              <span className="activity-text">
                <span className="activity-label">
                  {s.title ?? s.activity.label}
                  {s.activity.overnight && <em className="activity-overnight">overnight</em>}
                </span>
                <span className="activity-sub">
                  {[window ? windowText(window, s.activity.id, f) : null, s.tips[0] ?? s.band.label]
                    .filter(Boolean).join(" · ")}
                </span>
                {isOpen && s.tips.length > 1 && (
                  <span className="activity-tips">{s.tips.map((t) => <span key={t} className="activity-tip">• {t}</span>)}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {!compact && days.slice(1).map((d) => (
        <div key={d.date} className="activity-strip">
          <span className="strip-day">{dayName(d.date, today.date)}</span>
          <span className="strip-scores">
            {d.scores.map((s) => (
              <span key={s.activity.id} className="strip-score" style={{ color: s.band.color }}
                title={`${s.title ?? s.activity.label}: ${s.score} (${s.band.label})`}>
                {s.activity.label.split(" ").map((w) => w[0]).join("")}
                <b>{s.score}</b>
              </span>
            ))}
          </span>
        </div>
      ))}
    </WeatherCard>
  );
}
