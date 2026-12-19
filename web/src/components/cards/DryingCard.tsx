import type { DayPeriod, HourPeriod } from "../../lib/types";
import { dryingReport } from "../../lib/drying";
import { dryColor, CAUTION_ORANGE } from "../../lib/theme";
import { clock, monthDay } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { ScoreRing } from "../ui";

/**
 * Laundry from lib/drying.ts (DryingAdvisor port), rendered like the mobile
 * ui/home/SeasonalSections.kt DryingSection: the best window with a score ring, drying time,
 * the bring-it-in rain warning, and the seven-day index strip. The "My laundry is out" watch is
 * mobile-only (push notifications); the web shows the schedule without it.
 */
export function DryingCard({ hourly, daily, timeZone }: {
  hourly: HourPeriod[];
  daily: DayPeriod[];
  timeZone: string | null;
}) {
  const report = dryingReport(hourly, daily, timeZone);
  if (!report || report.hours.length === 0) return null;
  const best = report.best;
  const nowBlocker = report.hours[0]?.blocker ?? null;
  return (
    <WeatherCard title="Clothes drying">
      {best ? (
        <div className="dry-best">
          <ScoreRing score={best.index} color={dryColor(best.index)} size={48} />
          <div>
            <strong>Best: {smartDate(best.start)} {clock(best.start)} – {clock(best.end)}</strong>
            <p className="muted">A load should dry in about {best.hoursToDry.toFixed(1)} h</p>
          </div>
        </div>
      ) : (
        <p className="dry-none">
          {nowBlocker === "freezing" ? "Too cold to line-dry: wet clothes freeze below 32°F" :
            nowBlocker === "rain" ? "Rain: dry indoors today" :
            nowBlocker === "damp" ? "Too damp for clothes to dry outside" :
            "No good drying window in the next two days"}
        </p>
      )}
      {report.nextRain && (
        <p className="dry-rain" style={{ color: CAUTION_ORANGE }}>
          Rain likely around {smartDate(report.nextRain)} {clock(report.nextRain)}
          {report.nextRainChance != null ? ` (${report.nextRainChance}%)` : ""}: have laundry in before then
        </p>
      )}
      {report.days.length > 1 && (
        <div className="dry-strip">
          {report.days.map((d) => (
            <div key={d.date} className="dry-day" title={`${monthDay(d.date)}: ${d.blocker ?? d.score}`}>
              <span className="muted">{smartDate(d.date)}</span>
              <b style={{ color: dryColor(d.score) }}>{d.blocker === "freezing" ? "frz" : d.blocker === "rain" ? "rain" : d.score}</b>
            </div>
          ))}
        </div>
      )}
      <p className="fineprint muted">Line-dry odds from the NWS hourly forecast.</p>
    </WeatherCard>
  );
}

/** "Today" / "Tue" for a wall-date string, matching the mobile section's day labels. */
function smartDate(dateOrIso: string): string {
  const date = dateOrIso.slice(0, 10);
  const today = new Date();
  const iso = `${date}T12:00`;
  const d = new Date(iso);
  const diff = Math.round((d.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "short" });
}
