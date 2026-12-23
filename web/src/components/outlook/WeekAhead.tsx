import { useMemo } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod, RiversResponse, WeatherAlertItem } from "../../lib/types";
import { dayHazards, OUTAGE_COLORS, OUTAGE_LABELS, levelRank } from "../../lib/hazards";
import { storm2Day, type Storm2Day } from "../../lib/storm";
import { closureVisible, type ClosureRisk } from "../../lib/closures";
import { floodVisible } from "../../lib/flood";
import { DRIVE_LABELS, driveRank, type DriveWindow } from "../../lib/drive";
import {
  CLOSURE_SCHOOL_TITLE, CLOSURE_STORES_TITLE, closureWhy, driveWindow, driveWhy, floodLevel,
  schoolBand, storesBand,
} from "../../lib/stormtext";
import { CLOSURE_BAND_COLORS, DRIVE_COLORS } from "../../lib/theme";
import type { Formatter } from "../../lib/units";
import { weekday } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/**
 * The Outlook Home band's "Week ahead" card: seven day-columns with the ported outage score as
 * a bar (level color, height by score — mobile shows the same rating as a colored bolt on the
 * day rows) plus one icon per other active tracker: a drop for frozen-pipe risk, a flake for
 * morning frost/black ice, plus a wave for flood risk (FloodRisk.kt — the dot marks days the
 * flood chip would show: score ≥ 20 or a flood product, same rule as the chip). Storm-v2 (issue
 * #26) widens the strip with three compact band rows —
 * School, Stores, Drive — mirroring the outage column idiom (height = score / level, color = the
 * lib/theme ladders); hover any cell for the closureFactor/driveReason why-lines. Nothing to
 * flag across the whole week → no card (the rail's habit).
 */
export function WeekAhead({ daily, hourly, alerts, history, rivers, f, timeZone }: {
  daily: DayPeriod[];
  hourly: HourPeriod[];
  alerts: WeatherAlertItem[];
  history: HistoryResponse | null;
  /** /api/rivers feeds the flood wave's optional riverine term. */
  rivers: RiversResponse | null;
  /** The page's unit formatter: band tooltips read their why-lines in the user's units. */
  f: Formatter;
  timeZone: string | null;
}) {
  const days = daily.slice(0, 7);
  const hazards = useMemo(
    () => days.map((d) => dayHazards(d, daily, hourly, alerts, history, timeZone)),
    [days, daily, hourly, alerts, history, timeZone],
  );
  const storms = useMemo(
    () => days.map((d) => storm2Day(d, daily, hourly, alerts, history, timeZone, rivers)),
    [days, daily, hourly, alerts, history, timeZone, rivers],
  );
  const anyRisk = hazards.some((h) => h.outage.hasRisk || h.pipes != null || h.ice != null);
  const anyStorm = storms.some((s) => storm2Notable(s) || floodVisible(s.flood));
  if (days.length === 0 || (!anyRisk && !anyStorm)) return null;
  const schoolCells = storms.map((s, i) => bandCell(s.school, "SCHOOL", weekday(days[i].date), f));
  const storesCells = storms.map((s, i) => bandCell(s.stores, "STORES", weekday(days[i].date), f));
  const driveCells = storms.map((s, i) => driveCell(s, weekday(days[i].date), f));
  const anyClosure = schoolCells.some((c) => c.color != null) || storesCells.some((c) => c.color != null);

  return (
    <WeatherCard title="Week ahead" className="week-ahead-card">
      <div className="week-ahead">
        {days.map((d, i) => {
          const hz = hazards[i];
          const st = storms[i];
          const flood = st && floodVisible(st.flood) ? st.flood : null;
          const level = hz.outage.level;
          const showBar = hz.outage.hasRisk && hz.outage.score > 0;
          return (
            <div key={d.date} className="wa-col" title={
              [
                `${weekday(d.date)}: outage risk ${OUTAGE_LABELS[level]} (${hz.outage.score})`,
                hz.pipes ? `frozen pipes ${OUTAGE_LABELS[hz.pipes.level]}` : null,
                hz.ice ? `morning ${hz.ice.blackIce ?? ""}${hz.ice.frost ? (hz.ice.blackIce ? " + frost" : "frost") : ""}` : null,
                flood ? `flood ${floodLevel(flood.level)} (${flood.score})` : null,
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
                {flood && <WaWave color={OUTAGE_COLORS[flood.level]} title={`Flood risk ${OUTAGE_LABELS[flood.level]}`} />}
              </span>
            </div>
          );
        })}
      </div>
      {anyStorm && (
        <div className="wa-rows">
          {anyClosure && <WaBandRow label={CLOSURE_SCHOOL_TITLE} cells={schoolCells} />}
          {anyClosure && <WaBandRow label={CLOSURE_STORES_TITLE} cells={storesCells} />}
          {driveCells.some((c) => c.color != null) && <WaBandRow label="Drive" cells={driveCells} />}
        </div>
      )}
      <p className="fineprint muted">
        Bar: power-outage risk (height = score, color = level) · drop: frozen pipes · flake: morning
        frost or black ice · wave: flood risk. Band rows: closure scores for the morning commute (height = score, hover
        for why) and the drive row marking mornings the roads reach “allow time” or worse. Open any
        day under “7 days” for the prep steps.
      </p>
    </WeatherCard>
  );
}

/** Anything the storm-v2 models have to say about this day at all? (StormV2.mornings' gate.) */
function storm2Notable(s: Storm2Day): boolean {
  return closureVisible(s.school) || closureVisible(s.stores) ||
    s.drive.some((w) => w.name === "MORNING" && driveRank[w.level] >= driveRank.CAUTION);
}

interface BandCell {
  color: string | null;
  /** Bar fill, 6–100 (%). */
  height: number;
  title: string;
}

/** One closure-tier cell: quiet unless the tier is visible; bar height = the score. */
function bandCell(risk: ClosureRisk, tier: "SCHOOL" | "STORES", day: string, f: Formatter): BandCell {
  if (!closureVisible(risk)) return { color: null, height: 0, title: `${day}: ${tier === "SCHOOL" ? CLOSURE_SCHOOL_TITLE : CLOSURE_STORES_TITLE}: ${tier === "SCHOOL" ? schoolBand(risk.band) : storesBand(risk.band)}` };
  const words = tier === "SCHOOL" ? schoolBand(risk.band) : storesBand(risk.band);
  const why = closureWhy(risk, f);
  return {
    color: CLOSURE_BAND_COLORS[risk.band],
    height: Math.max(risk.score, 12),
    title: `${day}: ${tier === "SCHOOL" ? CLOSURE_SCHOOL_TITLE : CLOSURE_STORES_TITLE} ${words} (${risk.score})${why.length ? ` — ${why.join("; ")}` : ""}`,
  };
}

/**
 * One drive cell — the phone's StormV2.mornings rule per column: the MORNING window, notable only
 * once roads reach CAUTION. (The storm card's chips speak for a single morning picked by
 * stormMorningFor — first storm day after today, else the storm's day — same rule as the phone's
 * StormV2.view; this strip shows every day's morning instead, which is what a week view is for.)
 */
function driveCell(s: Storm2Day, day: string, f: Formatter): BandCell {
  const w = s.drive.find((x) => x.name === "MORNING" && driveRank[x.level] >= driveRank.CAUTION);
  if (!w) return { color: null, height: 0, title: `${day}: roads looking fine` };
  return {
    color: DRIVE_COLORS[w.level],
    height: ((driveRank[w.level] + 1) / 5) * 100,
    title: driveTitle(day, w, f),
  };
}

/** The week's worst-drive title line; also used by the storm card's Week-ahead jump later. */
function driveTitle(day: string, w: DriveWindow, f: Formatter): string {
  const why = driveWhy(w, f);
  return `${day}: ${driveWindow(w.name)}: ${DRIVE_LABELS[w.level]}${why.length ? ` — ${why.join("; ")}` : ""}`;
}

function WaBandRow({ label, cells }: { label: string; cells: BandCell[] }) {
  return (
    <div className="wa-row">
      <span className="wa-row-label">{label}</span>
      <div className="wa-row-cells">
        {cells.map((c, i) => (
          <span key={i} className="wa-band" title={c.title}>
            {c.color
              ? <i className="wa-band-bar" style={{ height: `${c.height}%`, background: c.color }} />
              : <i className="wa-band-quiet">·</i>}
          </span>
        ))}
      </div>
    </div>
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

/** A compact flood wave (the Week-ahead column's flood mark, the chip family's glyph). */
function WaWave({ color, title }: { color: string; title: string }) {
  return (
    <svg width="12" height="10" viewBox="0 0 12 10" aria-label={title}>
      <path fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" d="M1 3c1.3-1.4 2.6-1.4 3.9 0S8.5 4.4 9.8 3s1.9-1.2 1.2-.4" />
      <path fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" d="M1 7.5c1.3-1.4 2.6-1.4 3.9 0S8.5 8.9 9.8 7.5s1.9-1.2 1.2-.4" />
    </svg>
  );
}
