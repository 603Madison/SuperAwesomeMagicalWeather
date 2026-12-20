import { useMemo, useState, type ReactNode } from "react";
import { DEFAULT_ACTIVITIES, bestWindow, type ActivityScore, type BestWindowResult, type DayActivityScores } from "../../lib/activities";
import type { HourPeriod } from "../../lib/types";
import { dayName, hourLabel, monthDay } from "../../lib/time";
import { SCORE_BANDS } from "../../lib/theme";
import { WeatherCard } from "../WeatherCard";
import { ScoreRing } from "../ui";

/**
 * The Outlook hero: a 7-day × activity heat matrix (mobile OutlookSections.kt's scores and bands
 * drawn as a grid instead of a wall of rows). Cells carry the band color with an opacity ramp,
 * today's column is outlined, and tips live in tooltips and one line under the grid — never
 * repeated per row. The six rings up top are today's scores; tapping one traces that activity's
 * week. Scores/windows: lib/activities.ts (unchanged computation).
 */
export interface WeekPick {
  date: string;
  row: ActivityScore;
  window: BestWindowResult | null;
}

/** The week's single best (activity, day) and its best window; ties favor the earlier day. */
export function bestPick(days: DayActivityScores[], hourly: HourPeriod[], timeZone: string | null | undefined): WeekPick | null {
  let top: { date: string; row: ActivityScore } | null = null;
  for (const d of days) for (const r of d.scores) {
    if (!top || r.score > top.row.score) top = { date: d.date, row: r };
  }
  if (!top) return null;
  return { date: top.date, row: top.row, window: bestWindow(top.row.activity.id, hourly, top.date, timeZone) };
}

/** Band color with the score's strength as opacity — dark-first safe (a tint, not a fill). */
const cellTint = (score: number, color: string) =>
  `color-mix(in srgb, ${color} ${Math.round(14 + (score / 100) * 62)}%, transparent)`;

const softTip = (tip: string) => tip.charAt(0).toLowerCase() + tip.slice(1);

export function ActivityBoard({ days, hourly, timeZone }: {
  days: DayActivityScores[];
  hourly: HourPeriod[];
  timeZone: string | null;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<ReactNode | null>(null);
  const best = useMemo(() => bestPick(days, hourly, timeZone), [days, hourly, timeZone]);
  if (days.length === 0) return null;
  const today = days[0].date;
  const rows = DEFAULT_ACTIVITIES.filter((a) => days.some((d) => d.scores.some((s) => s.activity.id === a.id)));
  const bestLine = best
    ? <>Best: <b>{best.row.title ?? best.row.activity.label}</b>{" "}{dayName(best.date, today)}
      {best.window ? ` ${hourLabel(best.window.startIso)}–${hourLabel(best.window.endIso)}` : ""} — {softTip(best.row.tips[0] ?? best.row.band.label)}</>
    : null;

  return (
    <WeatherCard title="Outdoor outlook" className="board-card">
      <div className="ring-row" role="group" aria-label="Today's activities — pick one to trace its week">
        {days[0].scores.map((s) => (
          <button
            key={s.activity.id}
            type="button"
            className={`ring-pick ${picked === s.activity.id ? "on" : ""}`}
            aria-pressed={picked === s.activity.id}
            title={`${s.title ?? s.activity.label}: ${s.tips.join(" · ") || s.band.label}`}
            onClick={() => setPicked((p) => (p === s.activity.id ? null : s.activity.id))}
            onMouseEnter={() => setHovered(<>{s.title ?? s.activity.label} today: <b>{s.score}</b> — {softTip(s.tips[0] ?? s.band.label)}</>)}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered(<>{s.title ?? s.activity.label} today: <b>{s.score}</b> — {softTip(s.tips[0] ?? s.band.label)}</>)}
            onBlur={() => setHovered(null)}
          >
            <ScoreRing score={s.score} color={s.band.color} size={46} />
            <span>{s.title ?? s.activity.label}</span>
          </button>
        ))}
      </div>
      <div className="heat-wrap">
        <table className="heat">
          <thead>
            <tr>
              <th className="heat-corner" aria-hidden="true" />
              {days.map((d) => (
                <th key={d.date} scope="col" className={d.date === today ? "is-today" : undefined} title={monthDay(d.date)}>
                  {dayName(d.date, today)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className={picked === a.id ? "row-on" : undefined}>
                <th scope="row">{a.label}{a.overnight && <em className="heat-overnight">overnight</em>}</th>
                {days.map((d) => {
                  const s = d.scores.find((x) => x.activity.id === a.id) ?? null;
                  if (!s) return <td key={d.date} className="off" aria-label={`${a.label} on ${dayName(d.date, today)}: not in season`}>–</td>;
                  const tip = (
                    <>{s.title ?? a.label} {dayName(d.date, today)}: <b>{s.score}</b> — {softTip(s.tips[0] ?? s.band.label)}</>
                  );
                  return (
                    <td
                      key={d.date}
                      className={d.date === today ? "is-today" : undefined}
                      style={{ background: cellTint(s.score, s.band.color) }}
                      tabIndex={0}
                      aria-label={`${a.label} on ${dayName(d.date, today)}: ${s.score} of 100, ${s.band.label}`}
                      title={`${s.title ?? a.label} · ${dayName(d.date, today)}: ${s.score}/100 (${s.band.label})\n${s.tips.join("\n") || s.band.label}`}
                      onMouseEnter={() => setHovered(tip)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered(tip)}
                      onBlur={() => setHovered(null)}
                    >
                      {s.score}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="board-foot">
        <p className="best-line">{hovered ?? bestLine}</p>
        <div className="band-key" aria-hidden="true">
          {SCORE_BANDS.map((b) => <span key={b.label}><i style={{ background: b.color }} />{b.label}</span>)}
        </div>
      </div>
    </WeatherCard>
  );
}
