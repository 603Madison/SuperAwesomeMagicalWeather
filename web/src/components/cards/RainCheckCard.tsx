import type { DayPeriod, HistoryResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { rainCheck, verdict } from "../../lib/raincheck";
import { dayName } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

/**
 * "Did it rain?" — the mobile ui/home/RainCheckSection.kt card. The web can't pair yesterday
 * with the chance issued for it (no stored forecast log server-side), so it compares today's
 * observed rain from /api/history against today's forecast chance, and says so in the footer.
 * The verdict wording is the mobile Day.verdict; HomeScreen.kt only shows the card while the
 * last measured day is within a few days.
 */
export function RainCheckCard({ history, daily, f, timeZone }: {
  history: HistoryResponse | null;
  daily: DayPeriod[];
  f: Formatter;
  timeZone: string | null;
}) {
  const report = rainCheck(history, daily, timeZone);
  if (!report || !report.fresh || !report.today) return null;
  const { today, dots } = report;
  return (
    <WeatherCard title="Did it rain?" action={<StaleNote slice="history" />}>
      <p className="rain-verdict">{todayText(today.chance, today.observedMm, today.rained, f)}</p>
      {dots.length >= 3 && (
        <>
          <div className="rain-dots" role="img"
            aria-label={`Last ${dots.length} days: rain on ${dots.filter((d) => d.rained).length}.`}>
            {dots.map((d) => (
              <span key={d.date} className={`rain-dot ${d.rained ? "wet" : ""}`} title={`${dayName(d.date, dots[dots.length - 1]?.date ?? d.date)}: ${f.precipitation(d.precipMm)}`} />
            ))}
          </div>
          <p className="fineprint muted">Dots filled where measurable rain fell (0.01″ or more).</p>
        </>
      )}
      <p className="fineprint muted">
        Today's observed total against today's forecast chance; NOAA's daily analysis can miss a
        passing shower.
      </p>
    </WeatherCard>
  );
}

/** RainCheckSection's "$Day: $verdict" line, lowercased after the colon like the mobile card. */
function todayText(chance: number, rainMm: number, rained: boolean, f: Formatter): string {
  const v = verdict(chance, rainMm, rained, f);
  return `Today: ${v.charAt(0).toLowerCase() + v.slice(1)}`;
}
