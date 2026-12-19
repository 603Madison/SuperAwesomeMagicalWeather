import type { RiverGage, RiversResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { mToFt } from "../../lib/units";
import { gageRising } from "../../lib/water";
import { smart } from "../../lib/time";
import { CAUTION_ORANGE } from "../../lib/theme";
import { WeatherCard } from "../WeatherCard";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";

/**
 * Rivers glance card from /api/rivers: the nearest USGS gages with flow (ft³/s for US users —
 * Formatters.kt discharge — m³/s metric), stage height, water temperature and the 6-hour trend.
 * Trend display threshold: ExtraSections.kt shows it at ≥0.1 ft; the caution color marks
 * Water.kt's `rising` (≥0.5 ft in 6 hours).
 */
export function RiversCard({ rivers, f, timeZone }: { rivers: RiversResponse; f: Formatter; timeZone: string | null }) {
  const gages = rivers.gages.slice(0, 4);
  if (gages.length === 0) return null;
  return (
    <WeatherCard title="Rivers">
      <ul className="gage-list">
        {gages.map((g) => <GageRow key={g.id} g={g} f={f} timeZone={timeZone} />)}
      </ul>
      <p className="fineprint muted">USGS Water Data, nearest {gages.length} of {rivers.gages.length} gages</p>
    </WeatherCard>
  );
}

function GageRow({ g, f, timeZone }: { g: RiverGage; f: Formatter; timeZone: string | null }) {
  const changeFt = g.stageChange6hM != null ? mToFt(g.stageChange6hM) : null;
  const showTrend = changeFt != null && Math.abs(changeFt) >= 0.1;
  const rising = gageRising(g);
  return (
    <li className="gage-item">
      <div className="gage-head">
        <strong>{g.name}</strong>
        <span className="muted fineprint">{f.distance(g.distanceKm)} away</span>
      </div>
      <p className="gage-numbers">
        {[
          g.dischargeCms != null ? `Flow ${f.dischargeCms(g.dischargeCms)}` : null,
          g.stageM != null ? `Height ${f.height(g.stageM)}` : null,
          g.waterTempC != null ? `Water ${f.temperature(g.waterTempC)}` : null,
        ].filter(Boolean).join("  ·  ")}
      </p>
      {showTrend && (
        <p className="gage-trend" style={{ color: rising ? CAUTION_ORANGE : undefined }}>
          {changeFt! > 0 ? <ArrowUpRight size={14} aria-hidden="true" /> : <ArrowDownRight size={14} aria-hidden="true" />}
          {changeFt! > 0 ? "Rising" : "Falling"} {f.height(Math.abs(g.stageChange6hM ?? 0))} in 6 hours
        </p>
      )}
      {g.observedAt && <p className="fineprint muted">{smart(g.observedAt, timeZone)}</p>}
    </li>
  );
}
