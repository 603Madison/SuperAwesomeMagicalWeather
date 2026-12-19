import type { DayPeriod, HistoryResponse } from "../../lib/types";
import { FOLIAGE_LABELS, FOLIAGE_NOTES, foliageReport, type FoliageStageId } from "../../lib/seasonal";
import { FOLIAGE_GRADIENT } from "../../lib/theme";
import { dayName, monthDay, todayDateInZone } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/** Stage positions along the green→bare bar (SeasonalSections.kt FoliageBar). */
const STAGE_X: Record<FoliageStageId, number> = {
  green: 0.04, turning: 0.2, moderate: 0.35, near_peak: 0.45, peak: 0.55, past_peak: 0.75, bare: 0.95,
};

/**
 * Fall foliage from lib/seasonal.ts (FoliageEstimator port) — the mobile SeasonalSections.kt
 * FoliageSection: stage label, estimated peak, color percent, the marker bar and the leaf-drop /
 * caveat lines. Hidden off-season, exactly like the mobile card (report() returns null outside
 * its window).
 */
export function FoliageCard({ daily, history, latitude, timeZone }: {
  daily: DayPeriod[];
  history: HistoryResponse | null;
  latitude: number;
  timeZone: string | null;
}) {
  const report = foliageReport(latitude, history, daily, timeZone);
  if (!report) return null;
  const today = todayDateInZone(timeZone);
  const peak = report.estimatedPeak;
  const peakText =
    peak > today ? `Estimated peak around ${monthDay(peak)}` :
    peak === today ? "Estimated peak is about now" :
    `Peaked around ${monthDay(peak)}`;
  return (
    <WeatherCard title="Fall foliage">
      <p className="foliage-stage">{FOLIAGE_LABELS[report.todayStage]}</p>
      <p className="muted">{peakText} · about {report.todayColorPercent}% color</p>
      <svg viewBox="0 0 100 14" className="foliage-bar" role="img"
        aria-label={`Foliage stage ${FOLIAGE_LABELS[report.todayStage]} on a scale from green to bare`}>
        <defs>
          <linearGradient id="foliage-grad" x1="0" y1="0" x2="1" y2="0">
            {FOLIAGE_GRADIENT.map((c, i) => <stop key={c} offset={`${(i / (FOLIAGE_GRADIENT.length - 1)) * 100}%`} stopColor={c} />)}
          </linearGradient>
        </defs>
        <rect x={1} y={5} width={98} height={4} rx={2} fill="url(#foliage-grad)" />
        <circle cx={1 + STAGE_X[report.todayStage] * 98} cy={7} r={4} fill="#fff" stroke="var(--on-surface)" strokeWidth={1.5} />
      </svg>
      <div className="foliage-labels muted fineprint"><span>Green</span><span>Peak</span><span>Bare</span></div>
      {report.leafDropDays.length > 0 && (
        <p className="muted">
          Wind or heavy rain {report.leafDropDays.slice(0, 2).map((d) => dayName(d, today)).join(" and ")} will bring down many leaves.
        </p>
      )}
      {report.notes.map((n) => <p key={n} className="muted fineprint">{FOLIAGE_NOTES[n]}</p>)}
      <p className="fineprint muted">Estimated from latitude and recent NOAA temperatures; state reports are authoritative.</p>
    </WeatherCard>
  );
}
