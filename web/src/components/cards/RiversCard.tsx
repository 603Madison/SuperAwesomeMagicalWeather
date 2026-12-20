import type { RiverGage, RiversResponse } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import { mToFt } from "../../lib/units";
import { gageRising } from "../../lib/water";
import { smart } from "../../lib/time";
import { CAUTION_ORANGE } from "../../lib/theme";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

/**
 * Rivers from /api/rivers led by the nearest gauge: the flow as the headline number with the
 * 6-hour trend (ExtraSections.kt shows a trend at ≥0.1 ft; Water.kt calls ≥0.5 ft rising), then
 * the neighbors as one-line rows. Names are shortened for display, full in the title.
 */
export function RiversCard({ rivers, f, timeZone }: { rivers: RiversResponse; f: Formatter; timeZone: string | null }) {
  const gages = rivers.gages.slice(0, 4);
  if (gages.length === 0) return null;
  const [hero, ...rest] = gages;
  return (
    <WeatherCard title="Rivers" action={<StaleNote slice="rivers" />}>
      <div className="gage-hero">
        <p className="gage-hero-name" title={hero.name}>
          {shortName(hero.name)} <span className="muted fineprint">· {f.distance(hero.distanceKm)} away</span>
        </p>
        <p className="gage-flow" title={hero.dischargeCms != null ? `Flow ${f.dischargeCms(hero.dischargeCms)}` : undefined}>
          {(() => {
            if (hero.dischargeCms == null) return "—";
            const [value, unit] = splitUnit(f.dischargeCms(hero.dischargeCms));
            return <>{value}<span>{unit}</span></>;
          })()}
        </p>
        <p className="gage-hero-meta muted">
          {[
            hero.stageM != null ? `stage ${f.height(hero.stageM)}` : null,
            hero.waterTempC != null ? `water ${f.temperature(hero.waterTempC)}` : null,
          ].filter(Boolean).join(" · ")}
        </p>
        <TrendChip g={hero} f={f} />
      </div>
      {rest.length > 0 && (
        <ul className="gage-more">
          {rest.map((g) => (
            <li key={g.id}>
              <span title={g.name}>{shortName(g.name)}</span>
              <b>{f.dischargeCms(g.dischargeCms)}</b>
              <span className="muted">{f.distance(g.distanceKm)}</span>
            </li>
          ))}
        </ul>
      )}
      {hero.observedAt && <p className="fineprint muted">USGS Water Data, observed {smart(hero.observedAt, timeZone)}</p>}
    </WeatherCard>
  );
}

function TrendChip({ g, f }: { g: RiverGage; f: Formatter }) {
  const changeFt = g.stageChange6hM != null ? mToFt(g.stageChange6hM) : null;
  if (changeFt == null || Math.abs(changeFt) < 0.1) return null;
  const rising = gageRising(g);
  const up = changeFt > 0;
  return (
    <p className="trend-chip" style={{ color: up && rising ? CAUTION_ORANGE : undefined }}>
      {up ? <ArrowUpRight size={14} aria-hidden="true" /> : changeFt < 0 ? <ArrowDownRight size={14} aria-hidden="true" /> : <Minus size={14} aria-hidden="true" />}
      {up ? "Rising" : "Falling"} {f.height(Math.abs(g.stageChange6hM ?? 0))} in 6 h
    </p>
  );
}

/** "134 ft³/s" → ["134", "ft³/s"] for the big-figure-plus-unit treatment. */
function splitUnit(s: string): [string, string] {
  const i = s.lastIndexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
}

/** "OCONEE RIVER AT WASHINGTON" → "Oconee River"; the full name stays in the title attribute. */
function shortName(name: string): string {
  const base = name.split(/\s+(?:AT|NEAR|ABOVE|BELOW)\s+/i)[0].trim();
  const words = base.split(/\s+/).slice(0, 3);
  const title = words.map((w) => (w === w.toUpperCase() && w.length > 2 ? w.charAt(0) + w.slice(1).toLowerCase() : w)).join(" ");
  return title.length > 24 ? `${title.slice(0, 23)}…` : title;
}
