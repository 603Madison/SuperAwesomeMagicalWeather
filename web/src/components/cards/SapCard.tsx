import { useState } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { sapInSeason, sapReport, type SapRating } from "../../lib/seasonal";
import { sapColor, CAUTION_ORANGE } from "../../lib/theme";
import { addDays, todayDateInZone, weekday } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

const RATING_LABEL: Record<SapRating, string> = { none: "–", light: "light", good: "good", great: "great" };

/**
 * Maple sap from lib/seasonal.ts (YardOutlooks.kt SapAdvisor port): the mobile SapSection
 * wording — "Best runs: …" or the quiet verdicts, the warm-nights/deep-freeze notes, and the
 * seven-day strip of rating and night-low/day-high. Shown only while SapAdvisor.inSeason() is
 * true, exactly like the mobile Outlook screen.
 */
export function SapCard({ daily, hourly, history, f, latitude, timeZone }: {
  daily: DayPeriod[];
  hourly: HourPeriod[];
  history: HistoryResponse | null;
  f: Formatter;
  latitude: number;
  timeZone: string | null;
}) {
  const [open, setOpen] = useState(false);
  const today = todayDateInZone(timeZone);
  if (!sapInSeason(today, latitude)) return null;
  const report = sapReport(daily, hourly, history, timeZone);
  if (!report) return null;
  const best = report.days.filter((d) => d.rating === "good" || d.rating === "great");
  const headline = best.length === 0
    ? report.days.some((d) => d.rating === "light") ? "Light runs at best this week" : "No sap runs in the forecast"
    : `Best runs: ${best.sort((a, b) => b.score - a.score).slice(0, 3).sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => (d.date === today ? "today" : weekday(d.date))).join(", ")}`;
  const week = report.days.length >= 7 ? report.days : padWeek(report.days, today);
  return (
    <WeatherCard title="Maple sap" action={<StaleNote slice="history" />}>
      <p className="sap-headline">{headline}</p>
      {report.note === "warm_nights" && <p className="muted" style={{ color: CAUTION_ORANGE }}>Several nights above freezing: flow slows, and buds may end the season soon</p>}
      {report.note === "deep_freeze" && <p className="muted">Trees stay frozen: no flow until days get above freezing</p>}
      <div className="sap-strip">
        {week.slice(0, 7).map((d) => (
          <div key={d.date} className="sap-day">
            <span className="muted">{weekday(d.date)}</span>
            <b style={{ color: sapColor(d.rating) }}>{RATING_LABEL[d.rating]}</b>
            <span className="muted fineprint">{f.temperature(d.nightLowC)}/{f.temperature(d.highC)}</span>
          </div>
        ))}
      </div>
      {open && <p className="fineprint muted">Sap runs best after a night in the 20s °F and a sunny day in the 40s. Each day shows the night before's low and the day's high.</p>}
      <button type="button" className="text-button" onClick={() => setOpen((v) => !v)}>{open ? "Less" : "How this works"}</button>
    </WeatherCard>
  );
}

/** Days the forecast doesn't cover yet still get a "–" column, so the strip keeps its week shape. */
function padWeek(days: { date: string; rating: SapRating; score: number; nightLowC: number | null; highC: number | null }[], today: string) {
  const out = [...days];
  for (let i = out.length; i < 7; i++) {
    const date = addDays(out[out.length - 1]?.date ?? today, 1);
    out.push({ date, rating: "none", score: 0, nightLowC: null, highC: null });
  }
  return out;
}
