import { useMemo, useState } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod, RiversResponse, WeatherAlertItem } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import type { ClosureRisk } from "../../lib/closures";
import {
  STORM2_TRIGGER, gustRuns, storm2Day, stormMorningFor, stormNotable, stormRiskDays, stormSpan,
  stormWatch, worstRisk, type Storm2Day,
} from "../../lib/storm";
import { closureVisible } from "../../lib/closures";
import { floodVisible } from "../../lib/flood";
import { driveRank, worstLevel } from "../../lib/drive";
import {
  CLOSURE_SCHOOL_TITLE, CLOSURE_STORES_TITLE, STORM_TRIGGER_TITLE, closureWhy, driveVerdict,
  driveRung, driveWindow, driveWhy, floodLevel, floodWhy, gustRun, schoolBand, stormWindow, storesBand,
} from "../../lib/stormtext";
import { CLOSURE_BAND_COLORS, DRIVE_COLORS, STORM_ICON_COLORS } from "../../lib/theme";
import { describeOutageFactor, OUTAGE_COLORS, OUTAGE_LABELS } from "../../lib/hazards";
import { clock, dayName, hourLabel, nowWallMs, wallMs } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { WeatherIcon } from "../WeatherIcon";
import { StormTotalsCard } from "./StormTotalsCard";

/**
 * The storm card v2 (issue #26): what a 20 cm, 78 kph night actually means for doors, wheels and
 * wires. Replaces the quiet StormTotalsCard while the trigger is hot (≥5 cm snow, ≥12.7 mm
 * liquid, ≥2.5 mm ice or ≥64 kph gusts in the next 36 h of /api/forecast hourly). Mirrors the
 * phone's shared/.../ui/home/StormCard2.kt surface for surface: storm-window line, intensity
 * strip in the ui/.../WeatherIcon.kt palette, big-numeral totals, segmented wind-persistence
 * meter, and a risk-chip row (outage, flood, School & work, Stores & deliveries, drive) whose
 * taps expand why-lists. Closures and drive speak for stormMorningFor's morning; outage and flood
 * grade the worst of the storm's remaining days (stormRiskDays) — exactly the phone's StormV2.view
 * rule after the 2026-12-24 "two cards, one storm, two levels" fix. All numbers come
 * from lib/closures.ts / lib/drive.ts / lib/flood.ts, all wording from lib/stormtext.ts.
 */
export function StormCard2({ hourly, daily, alerts, history, rivers, f, timeZone, fallback = true, id }: {
  hourly: HourPeriod[];
  daily: DayPeriod[];
  alerts: WeatherAlertItem[];
  history: HistoryResponse | null;
  /** /api/rivers feeds the flood chip's optional riverine term (nearest gage within 15 km). */
  rivers: RiversResponse | null;
  f: Formatter;
  timeZone: string | null;
  /** Today's rail falls back to the plain totals card; the Outlook grid passes false and lets
   * the Week-ahead band carry quiet days (no duplicate card). */
  fallback?: boolean;
  id?: string;
}) {
  const watch = useMemo(() => stormWatch(hourly, daily, timeZone), [hourly, daily, timeZone]);
  const bundles = useMemo(
    () => daily.slice(0, 3).map((d) => storm2Day(d, daily, hourly, alerts, history, timeZone, rivers)),
    [daily, hourly, alerts, history, timeZone, rivers],
  );
  const [open, setOpen] = useState<ChipId | null>(null);

  if (!watch.triggered) {
    return fallback ? <StormTotalsCard hourly={hourly} daily={daily} f={f} timeZone={timeZone} /> : null;
  }

  const today = daily[0]?.date ?? watch.hours[0]?.start.slice(0, 10) ?? "";
  const span = stormSpan(watch.hours);
  // The strip: first-to-last notable hour, end-exclusive (the phone's StormV2.windowLine).
  const strip = span ? watch.hours.filter((h) => wallMs(h.start) >= wallMs(span.fromWall) && wallMs(h.start) < wallMs(span.toWall)) : watch.hours;
  const runs = gustRuns(watch.hours);
  const stormDays = [...new Set(watch.hours.filter(stormNotable).map((h) => h.start.slice(0, 10)))];
  // Closures and drive speak for the phone's chosen morning (stormMorningFor); outage and flood
  // grade the storm's worst remaining day (stormRiskDays + worstRisk — the phone's 2026-12-24
  // fix for chips reading "Elevated" under a day panel that says "Very high").
  const morningDate = stormMorningFor(stormDays, today);
  const morning = bundles.find((b) => b.date === morningDate) ?? null;
  const riskBundles = stormRiskDays(stormDays, today)
    .map((d) => bundles.find((b) => b.date === d))
    .filter((b): b is Storm2Day => b != null);
  const school = morning && closureVisible(morning.school) ? morning.school : null;
  const stores = morning && closureVisible(morning.stores) ? morning.stores : null;
  const drive = morning ? worstLevel(morning.drive, (w) => driveRank[w.level]) : null;
  const outage = worstRisk(riskBundles.map((b) => (b.outage.hasRisk ? b.outage : null)));
  const flood = worstRisk(riskBundles.map((b) => (floodVisible(b.flood) ? b.flood : null)));
  const maxGust = watch.gustKph ?? 0;
  // The numerals are the event's best estimate (lib/storm.ts stormWatch): per hazard the max of
  // the hourly sums and the text-backed daily entries — the Barrington rule, mirrored from the
  // phone's StormV2.totals. The strip above keeps the raw hourly shape.

  const chips: { key: ChipId; title: string; band: string; color: string; why: string[] }[] = [];
  if (outage) chips.push({ key: "outage", title: "Power outage", band: OUTAGE_LABELS[outage.level], color: OUTAGE_COLORS[outage.level], why: outage.factors.map((x) => describeOutageFactor(x, f)) });
  // Flood risk sits right after Power outage, before School & work (FloodRisk.kt, same 4-rung
  // ladder and colors as the outage chip — it reuses OutageLevel).
  if (flood) chips.push({ key: "flood", title: "Flood risk", band: floodLevel(flood.level), color: OUTAGE_COLORS[flood.level], why: floodWhy(flood, f) });
  if (school) chips.push({ key: "school", title: CLOSURE_SCHOOL_TITLE, band: schoolBand(school.band), color: CLOSURE_BAND_COLORS[school.band], why: closureWhy(school, f) });
  if (stores) chips.push({ key: "stores", title: CLOSURE_STORES_TITLE, band: storesBand(stores.band), color: CLOSURE_BAND_COLORS[stores.band], why: closureWhy(stores, f) });
  if (drive && drive.level !== "GOOD") chips.push({ key: "drive", title: driveWindow(drive.name), band: driveVerdict(drive.level), color: DRIVE_COLORS[drive.level], why: driveWhy(drive, f) });

  return (
    <WeatherCard id={id} title={STORM_TRIGGER_TITLE} className="storm2-card">
      <div className="storm2-head">
        <WeatherIcon condition={headIcon(watch.snowCm, watch.iceMm, watch.rainMm)} size={34} label="Incoming storm" />
        <p className="storm2-window">
          {span ? stormWindow(wallLabel(span.fromWall, today), wallLabel(span.toWall, today)) : "The storm is on the ground now"}
        </p>
      </div>
      <StormStrip strip={strip} today={today} nowWall={nowWallMs(timeZone)} f={f} />
      <div className="storm2-totals" role="group" aria-label="Storm totals">
        {watch.snowCm >= 0.1 && <Num label="Snow" dot={STORM_ICON_COLORS.snow} value={f.snow(watch.snowCm)} />}
        {watch.rainMm >= 0.5 && <Num label="Rain" dot={STORM_ICON_COLORS.rain} value={f.precipitation(watch.rainMm)} />}
        {watch.iceMm >= 0.1 && <Num label="Ice" dot={STORM_ICON_COLORS.ice} value={f.precipitation(watch.iceMm)} />}
        {watch.gustKph != null && maxGust > 0 && <Num label="Gusts" dot={STORM_ICON_COLORS.wind} value={f.windSpeed(watch.gustKph)} />}
      </div>
      {runs.length > 0 && (
        <ul className="gust-meters">
          {runs.map((r) => {
            const color = r.thresholdKph >= STORM2_TRIGGER.gustKph ? "#EF6C00" : "#E0A800";
            const line = gustRun(f.windSpeed(r.thresholdKph), r.hours, wallLabel(r.fromWall, today), wallLabel(r.toWall, today));
            return (
              <li key={r.thresholdKph} className="gm-row" title={line}>
                <span className="gm-segs" aria-hidden="true">
                  {Array.from({ length: Math.min(r.hours, 16) }, (_, i) => <i key={i} style={{ background: color }} />)}
                </span>
                {r.hours >= 2 && <span className="gm-line">{line}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {chips.length > 0 && (
        <div className="storm2-chips">
          <div className="chip-row">
            {chips.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`risk-chip ${open === c.key ? "on" : ""}`}
                style={{ background: tint(c.color, open === c.key ? 0.24 : 0.14) }}
                aria-expanded={open === c.key}
                onClick={() => setOpen(open === c.key ? null : c.key)}
              >
                <i className="chip-dot" style={{ background: c.color }} />
                <span className="rc-text">
                  <span className="rc-title">{c.title}{morningDate !== today ? ` · ${dayName(morningDate, today)}` : ""}</span>
                  <span className="rc-band" style={{ color: c.color }}>{c.band}</span>
                </span>
              </button>
            ))}
          </div>
          {open && (() => {
            const c = chips.find((x) => x.key === open);
            if (!c) return null;
            return (
              <div className="risk-why">
                {c.why.length
                  ? c.why.slice(0, 5).map((line) => <p key={line}>• {line}</p>)
                  : <p className="muted">Nothing significant behind this one.</p>}
              </div>
            );
          })()}
        </div>
      )}
      <p className="fineprint muted">Totals from the NWS forecast; they change as the storm nears. Tap a chip for why.</p>
    </WeatherCard>
  );
}

// ---------- pieces ----------

type ChipId = "school" | "stores" | "drive" | "outage" | "flood";

/** Rain as liquid not already counted in the snow/ice bars — the phone's StormV2.kt rainOf. */
function rainOf(h: HourPeriod): number {
  if ((h.snowCm ?? 0) >= 0.05 || (h.iceMm ?? 0) >= 0.05) return 0;
  return h.precipMm ?? 0;
}

/**
 * The head glyph, the phone's PrecipKind pick (SNOW icon / MIX reads as freezing rain / rain):
 * snow rules when it dominates the liquid, glaze or a wet band under snow takes the sleet icon,
 * otherwise it's a rain event.
 */
function headIcon(snowCm: number, iceMm: number, rainMm: number) {
  if (snowCm >= 2.5 && snowCm * 10 >= rainMm * 5) return { isDay: true, codes: [{ code: "snow", pop: null }] };
  if (iceMm >= 0.5 || (snowCm > 0 && rainMm > 0)) return { isDay: true, codes: [{ code: "rain_sleet", pop: null }] };
  return { isDay: true, codes: [{ code: "rain", pop: null }] };
}

/**
 * The intensity timeline: per-hour stacked bars in the ui/.../WeatherIcon.kt palette (Flake,
 * Drop, Mist) with gust ticks riding above, the phone's StormTimeline mirrored. Each hazard
 * scales to its own strongest hour so a modest ice band reads as tall as a rain band; the
 * absolute severity lives in the totals row (issue #26, cross-platform rule).
 */
function StormStrip({ strip, today, nowWall, f }: {
  strip: HourPeriod[]; today: string; nowWall: number; f: Formatter;
}) {
  if (strip.length === 0) return null;
  const maxSnow = Math.max(...strip.map((h) => h.snowCm ?? 0), 0);
  const maxRain = Math.max(...strip.map(rainOf), 0);
  const maxIce = Math.max(...strip.map((h) => h.iceMm ?? 0), 0);
  // barHeight: value/max coerced into 1.5–22 of 22 → 6.8–100 %.
  const bar = (value: number, max: number) => (value <= 0 || max <= 0 ? 0 : Math.min(Math.max((value / max) * 100, 6.8), 100));
  const legend: { label: string; color: string }[] = [];
  if (maxSnow > 0) legend.push({ label: "snow", color: STORM_ICON_COLORS.snow });
  if (maxRain > 0) legend.push({ label: "rain", color: STORM_ICON_COLORS.rain });
  if (maxIce > 0) legend.push({ label: "ice", color: STORM_ICON_COLORS.ice });
  return (
    <div className="storm-strip">
      <div className="ss-wind" aria-hidden="true">
        {strip.map((h) => {
          const gust = h.windGustKph ?? 0;
          // Gust ticks ride above the bars, one line color (the icon's Mist): the trigger height
          // for ≥64 kph, the slow-gust height for ≥40 — the phone's tiers, hidden below 40.
          const tier = gust >= STORM2_TRIGGER.gustKph ? 100 : gust >= 40 ? 58 : 0;
          return (
            <div key={h.start} className="ss-tick-cell" title={gust >= 40 ? `${hourLabel(h.start)} · gust ${f.windSpeed(gust)}` : undefined}>
              {tier > 0 && <i className="ss-tick" style={{ height: `${tier}%` }} />}
            </div>
          );
        })}
      </div>
      <div className="ss-bars" role="img" aria-label={`Hourly storm intensity, ${strip.length} hours`}>
        {strip.map((h) => (
          <div key={h.start} className="ss-col" title={hourTip(h, today, f)}>
            <i className="ss-seg ss-snow" style={{ height: `${bar(h.snowCm ?? 0, maxSnow)}%`, background: STORM_ICON_COLORS.snow }} />
            <i className="ss-seg ss-ice" style={{ height: `${bar(h.iceMm ?? 0, maxIce)}%`, background: STORM_ICON_COLORS.ice }} />
            <i className="ss-seg ss-rain" style={{ height: `${bar(rainOf(h), maxRain)}%`, background: STORM_ICON_COLORS.rain }} />
          </div>
        ))}
        {/* Sticky now marker: pinned at "now" inside the window (the strip starts at the first
            notable hour, which can be later than the current one — the phone marks that same
            hour with a bold primary "Now" label below). */}
        <span className="ss-now" aria-hidden="true" style={{ left: `calc(${nowPct(strip, nowWall)}% - 1px)` }} />
      </div>
      <div className="ss-times" aria-hidden="true">
        {strip.map((h, i) => {
          const isNow = wallMs(h.start) <= nowWall && nowWall < wallMs(h.start) + 3_600_000;
          const date = h.start.slice(0, 10);
          const newDay = i > 0 && date !== strip[i - 1].start.slice(0, 10);
          const lab = isNow ? "Now" : newDay ? dayName(date, today) : Number(h.start.slice(11, 13)) % 6 === 0 ? hourLabel(h.start) : "";
          return (
            <div key={h.start} className={`ss-time${newDay ? " new-day" : ""}${isNow ? " is-now" : ""}`}>
              {lab && <span>{lab}</span>}
            </div>
          );
        })}
      </div>
      {legend.length > 0 && (
        <div className="ss-legend">
          {legend.map((l) => (
            <span key={l.label}><i className="lg-dot" style={{ background: l.color }} />{l.label}</span>
          ))}
          <span className="lg-ticks">ticks: gusts</span>
        </div>
      )}
    </div>
  );
}

/** The now line's x-position across the strip's columns, 0–100 %. */
function nowPct(strip: HourPeriod[], nowWall: number): number {
  if (strip.length === 0) return 0;
  const first = wallMs(strip[0].start);
  const last = wallMs(strip[strip.length - 1].start) + 3_600_000;
  return Math.min(Math.max(((nowWall - first) / (last - first)) * 100, 0), 100);
}

function hourTip(h: HourPeriod, today: string, f: Formatter): string {
  const parts = [
    `${dayName(h.start.slice(0, 10), today)} ${clock(h.start)}`,
    (h.snowCm ?? 0) > 0 ? `snow ${f.snow(h.snowCm ?? 0)}` : null,
    (h.iceMm ?? 0) > 0 ? `ice ${f.precipitation(h.iceMm ?? 0)}` : null,
    rainOf(h) > 0 ? `rain ${f.precipitation(rainOf(h))}` : null,
    (h.precipMm ?? 0) > 0 && rainOf(h) !== (h.precipMm ?? 0) ? `liquid ${f.precipitation(h.precipMm ?? 0)}` : null,
    h.windGustKph != null ? `gust ${f.windSpeed(h.windGustKph)}` : null,
    h.temperatureC != null ? f.temperature(h.temperatureC) : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

/** "Today 7 PM" / "Tomorrow 6 AM" / "Fri 6 AM" (the phone wraps the same instants in time.smart). */
function wallLabel(wall: string, today: string): string {
  return `${dayName(wall.slice(0, 10), today)} ${hourLabel(wall)}`;
}

/** Chip backgrounds: the phone's Surface(color.copy(alpha = 0.12/0.24)) over the card. */
const tint = (color: string, alpha: number) => `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;

function Num({ label, dot, value }: { label: string; dot: string; value: string }) {
  return (
    <div className="st-num">
      <b>{value}</b>
      <span className="st-lab"><i className="chip-dot" style={{ background: dot }} />{label}</span>
    </div>
  );
}

/**
 * The closure + drive rows the 7-day expander reuses (issue #26), mirroring the phone's
 * StormV2.mornings: visible closure tiers, plus the MORNING window once roads reach CAUTION;
 * nothing to say → nothing rendered. Why-lines stay inline — the expansion is already open.
 */
export function Storm2Panels({ bundle, f }: { bundle: Storm2Day; f: Formatter }) {
  const school = closureVisible(bundle.school) ? bundle.school : null;
  const stores = closureVisible(bundle.stores) ? bundle.stores : null;
  const drive = bundle.drive.find((w) => w.name === "MORNING" && driveRank[w.level] >= driveRank.CAUTION) ?? null;
  const flood = floodVisible(bundle.flood) ? bundle.flood : null;
  if (!school && !stores && !drive && !flood) return null;
  return (
    <div className="hazards storm2-panels">
      {flood && (
        <div className="hazard-panel" style={{ background: tint(OUTAGE_COLORS[flood.level], 0.12) }}>
          <div className="hazard-head">
            <Wave color={OUTAGE_COLORS[flood.level]} />
            <span style={{ color: OUTAGE_COLORS[flood.level] }}>
              Flood risk: {OUTAGE_LABELS[flood.level]}
            </span>
            <span className="hazard-score">{flood.score}</span>
          </div>
          <p className="muted hazard-summary">{floodWhy(flood, f).join(" · ")}</p>
        </div>
      )}
      {school && <ClosurePanel title={CLOSURE_SCHOOL_TITLE} tier={school} f={f} />}
      {stores && <ClosurePanel title={CLOSURE_STORES_TITLE} tier={stores} f={f} />}
      {drive && (
        <div className="hazard-panel" style={{ background: tint(DRIVE_COLORS[drive.level], 0.12) }}>
          <div className="hazard-head">
            <Wheel color={DRIVE_COLORS[drive.level]} />
            <span style={{ color: DRIVE_COLORS[drive.level] }}>
              {driveWindow(drive.name)}: {driveRung(drive.level)}
              {drive.worstAt ? ` — around ${clock(drive.worstAt)}` : ""}
            </span>
          </div>
          <p className="muted hazard-summary">{[driveVerdict(drive.level), ...driveWhy(drive, f)].join(" · ")}</p>
        </div>
      )}
    </div>
  );
}

function ClosurePanel({ title, tier, f }: { title: string; tier: ClosureRisk; f: Formatter }) {
  const words = tier.tier === "SCHOOL" ? schoolBand(tier.band) : storesBand(tier.band);
  const color = CLOSURE_BAND_COLORS[tier.band];
  return (
    <div className="hazard-panel" style={{ background: tint(color, 0.12) }}>
      <div className="hazard-head">
        <Door color={color} />
        <span style={{ color }}>{`${title}: ${words}`}</span>
        <span className="hazard-score">{tier.score}</span>
      </div>
      <p className="muted hazard-summary">{closureWhy(tier, f).join(" · ") || "The morning commute looks passable."}</p>
    </div>
  );
}

/** A schoolhouse door glyph (the closure panels' mark). */
function Door({ color }: { color: string }) {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" aria-hidden="true" style={{ flex: "none" }}>
      <path fill={color} d="M1.5 14V2.2C1.5 1 4 0 6 0s4.5 1 4.5 2.2V14H7.6V9.6c0-.6-.7-1.1-1.6-1.1s-1.6.5-1.6 1.1V14H1.5Z" />
    </svg>
  );
}

/** A steering-wheel glyph (the drive panels' mark). */
function Wheel({ color }: { color: string }) {
  return (
    <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true" style={{ flex: "none" }}>
      <circle cx="6.5" cy="6.5" r="5.6" fill="none" stroke={color} strokeWidth="1.6" />
      <circle cx="6.5" cy="6.5" r="1.7" fill={color} />
      <path stroke={color} strokeWidth="1.4" d="M6.5 8.2v3.1M5 6 1.3 4.6M8 6l3.7-1.4" />
    </svg>
  );
}

/** A water/wave glyph (the flood panel's mark) — two stacked waves, matching the chip family. */
function Wave({ color }: { color: string }) {
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true" style={{ flex: "none" }}>
      <path fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" d="M1 4c1.5-1.6 3-1.6 4.5 0S8.5 5.6 10 4s2.5-1.4 3-.6" />
      <path fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" d="M1 9c1.5-1.6 3-1.6 4.5 0S8.5 10.6 10 9s2.5-1.4 3-.6" />
    </svg>
  );
}
