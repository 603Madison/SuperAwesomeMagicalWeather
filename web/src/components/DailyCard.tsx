import { useMemo, useState } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod, IconSpec, RiversResponse, WeatherAlertItem } from "../lib/types";
import type { Formatter } from "../lib/units";
import { clock, dayName } from "../lib/time";
import { TEMP_BAR } from "../lib/theme";
import {
  dayHazards, describeOutageFactor, describePipeFactor, iceColor, iceTitle, ICE_REASON_LABELS, iceTips,
  outagePrep, OUTAGE_COLORS, OUTAGE_LABELS, pipePrep, heatById, type DayHazards,
} from "../lib/hazards";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";
import { storm2Day } from "../lib/storm";
import { Storm2Panels } from "./cards/StormCard2";

/**
 * Seven days, one row each: name, icon, pop, and a bar showing the day's range on the week's
 * scale with the #5AA9F7→#F7B955→#F2784B temperature ramp (the mobile ui/.../TemperatureRange.kt).
 * Rows expand to the finer numbers — gusts, thunder, humidity and cloud ranges, snow and ice —
 * the same set the mobile 7-day expander shows, fed by the new /api/forecast daily fields, plus
 * the ported hazard panels: outage risk, morning frost/black ice and frozen pipes (the mobile
 * ForecastSections/HazardSections panels: chip, factor line, tap-for-prep list).
 */
export function DailyCard({ daily, hourly, alerts, history, rivers, heating, f, timeZone }: {
  daily: DayPeriod[];
  hourly: HourPeriod[];
  alerts: WeatherAlertItem[];
  history: HistoryResponse | null;
  /** /api/rivers feeds the flood panel's optional riverine term (nearest gage within 15 km). */
  rivers: RiversResponse | null;
  /** Settings › Home heating (HeatType ids); shapes the prep steps like mobile. */
  heating: string[];
  f: Formatter;
  timeZone: string | null;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const heat = useMemo(() => heatById(heating), [heating]);
  const hazards = useMemo(
    () => new Map(daily.map((d) => [d.date, dayHazards(d, daily, hourly, alerts, history, timeZone)])),
    [daily, hourly, alerts, history, timeZone],
  );
  // Storm-v2 (issue #26) closure + drive panels for the expansion, same slice discipline as
  // dayHazards (client-side over already-fetched slices, one pass per render).
  const storms = useMemo(
    () => new Map(daily.map((d) => [d.date, storm2Day(d, daily, hourly, alerts, history, timeZone, rivers)])),
    [daily, hourly, alerts, history, timeZone, rivers],
  );
  if (daily.length === 0) return null;
  const days = daily.slice(0, 7);
  const weekLow = Math.min(...days.map((d) => d.lowC ?? Infinity));
  const weekHigh = Math.max(...days.map((d) => d.highC ?? -Infinity));
  const span = Math.max(weekHigh - weekLow, 1);
  // The NWS daily list starts today, so the first entry names the "Today" row.
  const today = days[0]?.date ?? "";

  return (
    <WeatherCard title="7 days" className="daily-card">
      <svg width={0} height={0} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="temp-bar" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
            <stop offset="0%" stopColor={TEMP_BAR[0]} />
            <stop offset="50%" stopColor={TEMP_BAR[1]} />
            <stop offset="100%" stopColor={TEMP_BAR[2]} />
          </linearGradient>
        </defs>
      </svg>
      {days.map((d) => {
        const left = ((d.lowC ?? weekLow) - weekLow) / span * 100;
        const width = Math.max(((d.highC ?? weekHigh) - (d.lowC ?? weekLow)) / span * 100, 3);
        const isOpen = open === d.date;
        const hz = hazards.get(d.date) ?? null;
        const st = storms.get(d.date) ?? null;
        return (
          <div key={d.date} className="daily-row">
            <button
              type="button"
              className={"daily-head" + (width < 17 ? " narrow-range" : "")}
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : d.date)}
            >
              <span className="daily-name">
                {dayName(d.date, today)}
                {/* The compact 7-day mark, like the mobile row glyph: outage dot when something
                    actually raises the risk (models' hasRisk — explanatory notes don't count). */}
                {hz?.outage?.hasRisk && (
                  <i className="daily-risk-dot" style={{ background: OUTAGE_COLORS[hz.outage.level] }}
                    aria-label={`Outage risk ${OUTAGE_LABELS[hz.outage.level]}`} title={`Outage risk: ${OUTAGE_LABELS[hz.outage.level]}`} />
                )}
              </span>
              <WeatherIcon condition={d.day?.icon} size={26} label={`${d.day?.text ?? d.day?.condition ?? ""} daytime`} />
              <span className="daily-pop">{d.pop != null && d.pop >= 20 ? `${d.pop}%` : ""}</span>
              <span className="daily-low">{f.temperature(d.lowC)}</span>
              <span className="daily-bar-wrap">
                <svg className="daily-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <rect x={left} y={1} width={width} height={4} rx={2} fill="url(#temp-bar)" />
                </svg>
                {/* At ≥1440px the numbers move inside the bar ends (desktop nicety; hidden below). */}
                {width >= 17 && (
                  <>
                    <i className="daily-bar-lo" style={{ left: `calc(${Math.min(left, 86)}% + 4px)` }}>{f.temperature(d.lowC)}</i>
                    <i className="daily-bar-hi" style={{ right: `calc(${Math.max(100 - left - width, 0)}% + 4px)` }}>{f.temperature(d.highC)}</i>
                  </>
                )}
              </span>
              <span className="daily-high">{f.temperature(d.highC)}</span>
            </button>
            {isOpen && (
              <div className="daily-details">
                <div className="daily-halves">
                  <Half label="Day" icon={d.day?.icon} text={d.day?.text}
                    wind={d.day?.windSpeedKph != null ? f.wind(d.day.windSpeedKph, d.day.windDirection) : null}
                    precip={d.day?.precipMm} f={f} />
                  <Half label="Night" icon={d.night?.icon} text={d.night?.text}
                    wind={d.night?.windSpeedKph != null ? f.wind(d.night.windSpeedKph, d.night.windDirection) : null}
                    precip={d.night?.precipMm} f={f} />
                </div>
                <div className="daily-grid">
                  <Detail label="Precipitation" value={
                    [d.pop != null ? `${d.pop}%` : null,
                     d.precipMm != null && d.precipMm > 0 ? f.precipitation(d.precipMm) : null].filter(Boolean).join(" · ") || "—"
                  } />
                  {(d.snowCm ?? 0) > 0 && <Detail label="Snow" value={f.snow(d.snowCm!)} />}
                  {(d.iceMm ?? 0) > 0 && <Detail label="Ice" value={f.precipitation(d.iceMm!)} />}
                  {d.maxGustKph != null && <Detail label="Max gusts" value={f.windSpeed(d.maxGustKph)} />}
                  {d.thunderProb != null && <Detail label="Thunder" value={`${d.thunderProb}%`} />}
                  {d.humidityRange && <Detail label="Humidity" value={`${Math.round(d.humidityRange[0] * 100)}–${Math.round(d.humidityRange[1] * 100)}%`} />}
                  {d.cloudRange && <Detail label="Clouds" value={`${Math.round(d.cloudRange[0] * 100)}–${Math.round(d.cloudRange[1] * 100)}%`} />}
                  {d.sunrise && d.sunset && <Detail label="Sun" value={`↑ ${clock(d.sunrise)} ↓ ${clock(d.sunset)}`} />}
                </div>
                {hz && <HazardBlock hz={hz} heat={heat} f={f} />}
                {st && <Storm2Panels bundle={st} f={f} />}
                {timeZone && <p className="fineprint muted">Times in {timeZone}.</p>}
              </div>
            )}
          </div>
        );
      })}
    </WeatherCard>
  );
}

/**
 * The day expansion's hazard panels, mirroring the mobile OutagePanel/IcePanel/PipePanel:
 * a tinted chip with the level, the top factors as one muted line, and a "Prepare" list that
 * opens on click when there are steps (outage opens at HIGH+ like the Kotlin's canPrepare).
 */
function HazardBlock({ hz, heat, f }: { hz: DayHazards; heat: ReturnType<typeof heatById>; f: Formatter }) {
  const [showOutagePrep, setShowOutagePrep] = useState(false);
  const [showPipePrep, setShowPipePrep] = useState(false);
  const outage = hz.outage?.hasRisk ? hz.outage : null;
  const pipes = hz.pipes;
  const ice = hz.ice;
  const canPrepare = outage != null && (outage.level === "HIGH" || outage.level === "VERY_HIGH");
  return (
    <div className="hazards">
      {outage && (
        <div className="hazard-panel" style={{ background: tint(OUTAGE_COLORS[outage.level]) }}>
          <button
            type="button"
            className={`hazard-head ${canPrepare ? "clickable" : ""}`}
            disabled={!canPrepare}
            onClick={() => setShowOutagePrep((v) => !v)}
            aria-expanded={showOutagePrep}
          >
            <Bolt color={OUTAGE_COLORS[outage.level]} />
            <span style={{ color: OUTAGE_COLORS[outage.level] }}>Power outage risk: {OUTAGE_LABELS[outage.level]}</span>
            <span className="hazard-score">{outage.score}</span>
            {canPrepare && <span className="muted hazard-hint">{showOutagePrep ? "Hide" : "How to prepare"}</span>}
          </button>
          <p className="muted hazard-summary">
            {outage.factors.length
              ? outage.factors.slice(0, 4).map((ft) => describeOutageFactor(ft, f)).join(" · ")
              : "No significant wind, ice or heavy snow expected."}
          </p>
          {showOutagePrep && canPrepare && (
            <ul className="hazard-prep">
              <li className="hazard-prep-title">Get ready for an outage</li>
              {outagePrep(outage, heat).map((step) => <li key={step}>• {step}</li>)}
            </ul>
          )}
        </div>
      )}
      {ice && (
        <div className="hazard-panel" style={{ background: tint(iceColor(ice)) }}>
          <div className="hazard-head">
            <IceGlyph color={iceColor(ice)} />
            <span style={{ color: iceColor(ice) }}>{iceTitle(ice)}</span>
          </div>
          <p className="muted hazard-summary">
            {[
              ...ice.reasons.map((r) => ICE_REASON_LABELS[r]),
              `Low near ${f.temperatureWithUnit(ice.lowC)}${ice.coldestAt ? ` around ${clock(ice.coldestAt)}` : ""}`,
            ].join(" · ")}
          </p>
          {iceTips(ice).length > 0 && (
            <details className="hazard-details">
              <summary>{ice.blackIce ? "Before you drive" : "Before you head out"}</summary>
              <ul className="hazard-prep">
                {iceTips(ice).map((tip) => <li key={tip}>• {tip}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
      {pipes && (
        <div className="hazard-panel" style={{ background: tint(OUTAGE_COLORS[pipes.level]) }}>
          <button
            type="button"
            className="hazard-head clickable"
            onClick={() => setShowPipePrep((v) => !v)}
            aria-expanded={showPipePrep}
          >
            <Drop color={OUTAGE_COLORS[pipes.level]} />
            <span style={{ color: OUTAGE_COLORS[pipes.level] }}>Frozen pipe risk: {OUTAGE_LABELS[pipes.level]}</span>
            <span className="muted hazard-hint">{showPipePrep ? "Hide" : "How to prepare"}</span>
          </button>
          <p className="muted hazard-summary">{pipes.factors.map((ft) => describePipeFactor(ft, f)).join(" · ")}</p>
          {showPipePrep && (
            <ul className="hazard-prep">
              <li className="hazard-prep-title">Keep pipes from freezing</li>
              {pipePrep(pipes, heat, f).map((step) => <li key={step}>• {step}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** The panels' background: level color at 12%, like the Kotlin's color.copy(alpha = 0.12f). */
const tint = (color: string) => `color-mix(in srgb, ${color} 12%, transparent)`;

/** ForecastSections.kt PowerGlyph (bolt path), drawn inline. */
function Bolt({ color }: { color: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ flex: "none" }}>
      <path fill={color} d="M8.68 0 1.68 8.12h4.76L5.04 14 12.32 5.6H7.7z" />
    </svg>
  );
}

/** HazardSections.kt DropGlyph. */
function Drop({ color }: { color: string }) {
  return (
    <svg width="13" height="14" viewBox="0 0 13 14" aria-hidden="true" style={{ flex: "none" }}>
      <path fill={color} d="M6.5 0C4.2 3.4 1.5 6.4 1.8 9.4c.3 3 2 4.9 4.7 4.9s4.4-1.9 4.7-4.9C11.5 6.4 8.8 3.4 6.5 0Z" />
    </svg>
  );
}

/** HazardSections.kt IceGlyph: six arms from the center. */
function IceGlyph({ color }: { color: string }) {
  const arms = Array.from({ length: 6 }, (_, i) => {
    const a = ((90 + i * 60) * Math.PI) / 180;
    return <line key={i} x1={7} y1={7} x2={7 + 6 * Math.cos(a)} y2={7 - 6 * Math.sin(a)} stroke={color} strokeWidth="1.7" strokeLinecap="round" />;
  });
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ flex: "none" }}>{arms}</svg>;
}

function Half({ label, icon, text, wind, precip, f }: {
  // Half is missing when NWS didn't issue that part (tonight after sunset: day is null).
  label: string; icon: IconSpec | null | undefined; text: string | null | undefined; wind: string | null; precip: number | null | undefined; f: Formatter;
}) {
  if (!icon && !text) return null;
  return (
    <div className="daily-half">
      <WeatherIcon condition={icon} size={30} label={`${label}: ${text ?? ""}`} />
      <div>
        <strong>{label}</strong>
        <span>{[text, wind, precip != null && precip > 0 ? f.precipitation(precip) : null].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <span className="daily-detail">
      <span className="muted">{label}</span>
      <b>{value}</b>
    </span>
  );
}
