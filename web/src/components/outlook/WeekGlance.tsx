import type { ReactNode } from "react";
import { CloudRain, Sparkles, Sun, Trophy } from "lucide-react";
import type { ActivityScore, DayActivityScores } from "../../lib/activities";
import type { AuroraBand, DayPeriod } from "../../lib/types";
import { dayName, instant } from "../../lib/time";
import { kpColor } from "../cards/AuroraCard";
import type { WeekPick } from "./ActivityBoard";

/**
 * The Outlook top strip: "this week at a glance" as four bold stat tiles — the week's best
 * pick, the roughest day, the clearest skies and the aurora peak. Numbers and names, no
 * sentences; the wording lives in the matrix tooltips and card footers instead.
 */
interface Tile {
  id: string;
  icon: ReactNode;
  color: string;
  num: string;
  unit?: string;
  label: string;
  note: string;
}

export function WeekGlance({ days, daily, aurora, best, timeZone }: {
  days: DayActivityScores[];
  daily: DayPeriod[];
  aurora: { bands: AuroraBand[] } | null;
  best: WeekPick | null;
  timeZone: string | null;
}) {
  if (days.length === 0) return null;
  const today = days[0].date;
  const tiles: Tile[] = [];

  if (best) {
    tiles.push({
      id: "best",
      icon: <Trophy size={16} aria-hidden="true" />,
      color: best.row.band.color,
      num: String(best.row.score),
      unit: "/100",
      label: "Best conditions",
      note: `${best.row.title ?? best.row.activity.label} · ${dayName(best.date, today)}`,
    });
  }

  // The roughest day = the day whose most-doable activity scores worst.
  let worst: { date: string; row: ActivityScore } | null = null;
  for (const d of days) {
    const top = d.scores[0];
    if (top && (!worst || top.score < worst.row.score)) worst = { date: d.date, row: top };
  }
  if (worst && worst.row.score < 80) {
    tiles.push({
      id: "worst",
      icon: <CloudRain size={16} aria-hidden="true" />,
      color: worst.row.band.color,
      num: dayName(worst.date, today),
      label: "Roughest day",
      note: worst.row.tips[0] ?? `Only ${worst.row.band.label.toLowerCase()} for plans`,
    });
  }

  const clearest = clearestDay(daily);
  if (clearest != null) {
    tiles.push({
      id: "sun",
      icon: <Sun size={16} aria-hidden="true" />,
      color: "var(--tertiary)",
      num: `${clearest.pct}%`,
      label: "Sun window",
      note: `Clearest skies · ${dayName(clearest.date, today)}`,
    });
  }

  if (aurora && aurora.bands.length > 0) {
    const peak = aurora.bands.reduce((a, b) => (b.kp > a.kp ? b : a));
    tiles.push({
      id: "aurora",
      icon: <Sparkles size={16} aria-hidden="true" />,
      color: kpColor(peak.kp),
      num: peak.kp.toFixed(1),
      unit: "Kp",
      label: "Aurora peak",
      note: `${instant(peak.timeTag, timeZone)} · ${peak.kind}`,
    });
  }

  if (tiles.length < 2) return null;
  return (
    <section className="week-glance" aria-label="This week at a glance">
      {tiles.map((t) => (
        <article key={t.id} className="stat-tile" style={{ ["--stat-color" as string]: t.color }}>
          <span className="stat-label">{t.icon} {t.label}</span>
          <p className="stat-num">{t.num}{t.unit && <span className="stat-unit">{t.unit}</span>}</p>
          <p className="stat-note muted">{t.note}</p>
        </article>
      ))}
    </section>
  );
}

/** The day with the lowest mean cloud cover (OutlookText's "clear skies" measure, as a percent). */
function clearestDay(daily: DayPeriod[]): { date: string; pct: number } | null {
  let best: { date: string; pct: number } | null = null;
  for (const d of daily.slice(0, 7)) {
    const mid = d.cloudRange ? (d.cloudRange[0] + d.cloudRange[1]) / 2 : null;
    if (mid == null) continue;
    const pct = Math.round((1 - mid) * 100);
    // Ties favor the nearer day.
    if (!best || pct > best.pct) best = { date: d.date, pct };
  }
  return best && best.pct >= 40 ? { ...best } : null;
}
