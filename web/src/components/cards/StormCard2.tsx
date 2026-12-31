import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DayPeriod, HistoryResponse, HourPeriod, OutageResponse, PastHour, RiversResponse, WeatherAlertItem } from "../../lib/types";
import type { Formatter } from "../../lib/units";
import type { Storm2Day } from "../../lib/storm";
import {
  gustRuns, storm2Day, stormMorningFor, stormNotable, stormRiskDays, stormSpan, stormWatch, worstRisk,
} from "../../lib/storm";
import { closureVisible } from "../../lib/closures";
import { floodVisible } from "../../lib/flood";
import { driveRank, worstLevel } from "../../lib/drive";
import {
  buildRecap, clearStormSnapshot, loadStormSnapshot, loadStormSnapshotRaw, recapExpired, recapSentence,
  recordStormSnapshot, snapshotFrom,
} from "../../lib/stormrecap";
import { amountTile, gustTile, hoursTile, rateLabel, rateTile, type TileValue } from "../../lib/stormstats";
import type { ClosureRisk } from "../../lib/closures";
import {
  CLOSURE_SCHOOL_TITLE, CLOSURE_STORES_TITLE, STORM_TRIGGER_TITLE, closureWhy, driveRung,
  driveVerdict, driveWindow, driveWhy, floodLevel, floodWhy, schoolBand, storesBand,
} from "../../lib/stormtext";
import { CLOSURE_BAND_COLORS, DRIVE_COLORS, STORM_ICON_COLORS } from "../../lib/theme";
import { describeOutageFactor, OUTAGE_COLORS, OUTAGE_LABELS } from "../../lib/hazards";
import { clock, dayName, hourLabel, nowWallMs, wallMs } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StormTotalsCard } from "./StormTotalsCard";

/**
 * The storm card v3 (issue follow-up, owner approvals 2026-12-27/28): the cockpit's facts laid
 * out as the approved "A2 dashboard" — countdown header, an unboxed stats line, one SVG curve
 * (per-hour rain/snow/ice bars + a continuous gust line + begin/end flags), "what to expect"
 * phase sentences, the live utility-outage row, and risk meters (verdict, score/100, bar, the
 * same why-lists behind a click). When the trigger lapses the card no longer vanishes: a
 * persisted snapshot + /api/forecast's `past` series keep it up for ~36 h as a "Storm passed"
 * recap of what actually fell (stormrecap.ts). Phone parity anchors noted inline; wording comes
 * from lib/stormtext.ts, numbers from lib/{storm,closures,drive,flood,hazards}.ts.
 */
export function StormCard2({ hourly, daily, alerts, history, rivers, outages, past, placeKey, f, timeZone, fallback = true, id }: {
  hourly: HourPeriod[];
  daily: DayPeriod[];
  alerts: WeatherAlertItem[];
  history: HistoryResponse | null;
  /** /api/rivers feeds the flood chip's optional riverine term (nearest gage within 15 km). */
  rivers: RiversResponse | null;
  /** /api/outages: the utility feed for the live row; null/unsupported drops the row. */
  outages?: OutageResponse | null;
  /** /api/forecast?past: the recap series (hours behind now, model analysis). */
  past?: PastHour[] | null;
  /** Per-place localStorage key for the persist-after-storm snapshot. */
  placeKey?: string | null;
  f: Formatter;
  timeZone: string | null;
  /** Today's rail falls back to the plain totals card; the Outlook grid passes false. */
  fallback?: boolean;
  id?: string;
}) {
  const watch = useMemo(() => stormWatch(hourly, daily, timeZone), [hourly, daily, timeZone]);
  const bundles = useMemo(
    () => daily.slice(0, 3).map((d) => storm2Day(d, daily, hourly, alerts, history, timeZone, rivers)),
    [daily, hourly, alerts, history, timeZone, rivers],
  );
  const [open, setOpen] = useState<ChipId | null>(null);
  const nowWall = nowWallMs(timeZone);
  const today = daily[0]?.date ?? "";

  const span = stormSpan(watch.hours);
  const strip = span ? watch.hours.filter((h) => wallMs(h.start) >= wallMs(span.fromWall) && wallMs(h.start) < wallMs(span.toWall)) : watch.hours;

  // ---------- persist-after-storm bookkeeping ----------
  useEffect(() => {
    if (!placeKey) return;
    if (watch.triggered && span) {
      // Merged, not overwritten: the strip only holds the hours still ahead (stormrecap.ts).
      recordStormSnapshot(placeKey, snapshotFrom(
        STORM_TRIGGER_TITLE, span.fromWall, span.toWall,
        { rainMm: watch.rainMm, snowCm: watch.snowCm, iceMm: watch.iceMm, gustKph: watch.gustKph },
        strip,
      ), Date.now());
    } else {
      const stale = loadStormSnapshotRaw(placeKey);
      if (stale && recapExpired(stale, Date.now(), timeZone)) clearStormSnapshot(placeKey);
    }
  }, [watch.triggered, placeKey, span?.fromWall, span?.toWall]); // eslint-disable-line react-hooks/exhaustive-deps

  const snap = useMemo(
    () => (!watch.triggered && placeKey ? loadStormSnapshot(placeKey, Date.now(), timeZone) : null),
    [watch.triggered, placeKey, past, timeZone],
  );
  const recap = useMemo(() => (snap ? buildRecap(snap, past ?? [], Date.now(), timeZone) : null), [snap, past, timeZone]);

  // ---------- recap mode ----------
  if (!watch.triggered) {
    if (recap) return <RecapCard recap={recap} outages={outages ?? null} f={f} today={today} timeZone={timeZone} id={id} />;
    return fallback ? <StormTotalsCard hourly={hourly} daily={daily} f={f} timeZone={timeZone} /> : null;
  }

  // ---------- live dashboard (approved mockup A2) ----------
  const stormHours = strip.length > 0 ? strip : watch.hours;
  const liquid = (h: HourPeriod) => rainOf(h) + (h.iceMm ?? 0);
  const maxHour = stormHours.reduce<{ mm: number; h: HourPeriod | null }>(
    (best, h) => ((h.precipMm ?? 0) > best.mm ? { mm: h.precipMm ?? 0, h } : best), { mm: 0, h: null },
  );
  const runs40 = gustRuns(watch.hours).find((r) => r.thresholdKph >= 40) ?? null;
  const gustiest = stormHours.reduce<HourPeriod | null>(
    (best, h) => ((h.windGustKph ?? 0) > (best?.windGustKph ?? 0) ? h : best), null,
  );
  const wetHours = stormHours.filter((h) => liquid(h) >= 0.2).length;
  const hoursOut = span ? Math.round((wallMs(span.fromWall) - nowWall) / 3_600_000) : 0;

  // Closures and drive speak for the next morning (stormMorningFor); outage and flood grade the
  // worst remaining day (stormRiskDays/worstRisk) — the phone's StormV2.view rule, unchanged.
  const stormDays = [...new Set(watch.hours.filter(stormNotable).map((h) => h.start.slice(0, 10)))];
  const morningDate = stormMorningFor(stormDays, today);
  const morning = bundles.find((b) => b.date === morningDate) ?? null;
  const riskBundles = stormRiskDays(stormDays, today)
    .map((d) => bundles.find((b) => b.date === d))
    .filter((b): b is Storm2Day => b != null);
  const outage = worstRisk(riskBundles.map((b) => (b.outage.hasRisk ? b.outage : null)));
  const flood = worstRisk(riskBundles.map((b) => (floodVisible(b.flood) ? b.flood : null)));
  const school = morning && closureVisible(morning.school) ? morning.school : null;
  const stores = morning && closureVisible(morning.stores) ? morning.stores : null;
  const drive = morning ? worstLevel(morning.drive, (w) => driveRank[w.level]) : null;

  const meters: Meter[] = [];
  if (outage) meters.push({
    key: "outage", name: "Power outage", verdict: OUTAGE_LABELS[outage.level], color: OUTAGE_COLORS[outage.level],
    score: outage.score, why: outage.factors.map((x) => describeOutageFactor(x, f)),
  });
  if (flood) meters.push({
    key: "flood", name: "Flood", verdict: floodLevel(flood.level), color: OUTAGE_COLORS[flood.level],
    score: flood.score, why: floodWhy(flood, f),
  });
  if (school) meters.push({
    key: "school", name: CLOSURE_SCHOOL_TITLE, verdict: schoolBand(school.band), color: CLOSURE_BAND_COLORS[school.band],
    score: school.score, why: closureWhy(school, f),
  });
  if (stores) meters.push({
    key: "stores", name: CLOSURE_STORES_TITLE, verdict: storesBand(stores.band), color: CLOSURE_BAND_COLORS[stores.band],
    score: stores.score, why: closureWhy(stores, f),
  });
  if (drive && drive.level !== "GOOD") meters.push({
    key: "drive", name: driveWindow(drive.name), verdict: driveVerdict(drive.level), color: DRIVE_COLORS[drive.level],
    score: DRIVE_SCORE[drive.level], why: driveWhy(drive, f),
  });

  const phases = expectLines(stormHours, span, f, today, liquid);
  const products = alerts
    .map((a) => a.event)
    .filter((e) => e && /wind|winter|storm|blizzard|flood|ice/i.test(e))
    .slice(0, 2);

  return (
    <WeatherCard id={id} title="" className="storm2-card s2v">
      <div className="s2v-head">
        <div>
          <h3 className="card-title s2v-title">{STORM_TRIGGER_TITLE}</h3>
          {products.length > 0 && (
            <div className="s2v-products">
              {products.map((e) => <span key={e} className={`s2v-chip ${/warning/i.test(e) ? "warn" : "watch"}`}>{e}</span>)}
            </div>
          )}
        </div>
        <div className="s2v-count">
          <b>{hoursOut >= 1 ? `in ${hoursOut} h` : hoursOut <= -STORM_TRIGGER_WINDOW_H ? "winding down" : "starting now"}</b>
          <span>{span ? `${wallLabel(span.fromWall, today)} → ${wallLabel(span.toWall, today)}` : "The storm is on the ground"}</span>
        </div>
      </div>

      <div className="s2v-stats">
        {watch.snowCm >= 0.5 && <Stat label="Snow" value={amountTile(f.snow(watch.snowCm))} sub={`${wetHours} h of it`} />}
        {watch.snowCm < 0.5 && <Stat label="Rain" value={amountTile(f.precipitation(watch.rainMm))} sub={`${wetHours} h of it`} />}
        {watch.iceMm >= 0.1 && <Stat label="Ice" value={amountTile(f.precipitation(watch.iceMm))} sub="glaze on the roads" />}
        <Stat
          label="Peak gust"
          value={gustTile(f, watch.gustKph)}
          sub={gustiest && runs40
            ? `${wallLabel(gustiest.start, today)} · ${runs40.hours} h over ${f.windSpeed(runs40.thresholdKph)}`
            : gustiest ? `around ${wallLabel(gustiest.start, today)}` : null}
        />
        <Stat
          label="Heaviest hour"
          value={rateTile(f, maxHour.h ? maxHour.mm : null)}
          sub={maxHour.h ? wallLabel(maxHour.h.start, today) : null}
        />
      </div>

      <StormCurve hours={stormHours} span={span} nowWall={nowWall} today={today} f={f} />

      {phases.length > 0 && (
        <div className="s2v-expect">
          <div className="s2v-h">What to expect</div>
          {phases.map((p) => (
            <div className="s2v-row" key={p.when}><b>{p.when}</b><p>{p.text}</p></div>
          ))}
        </div>
      )}

      <OutageLine outages={outages ?? null} />

      {meters.length > 0 && (
        <div className="s2v-meters">
          {meters.map((m) => (
            <button key={m.key} type="button" className="s2v-meter" aria-expanded={open === m.key} onClick={() => setOpen(open === m.key ? null : m.key)}>
              <span className="s2v-mtop">
                <span className="s2v-mname">{m.name}</span>
                <b style={{ color: m.color }}>{m.verdict}</b>
                <s>{m.score}/100</s>
              </span>
              <span className="s2v-mbar"><i style={{ width: `${Math.min(m.score, 100)}%`, background: m.color }} /></span>
              <span className="s2v-mwhy muted">{m.why[0] ?? ""}{m.why.length > 1 ? " · +" : ""}</span>
            </button>
          ))}
          {open && (() => {
            const m = meters.find((x) => x.key === open);
            if (!m) return null;
            return (
              <div className="risk-why">
                {m.why.length ? m.why.slice(0, 5).map((line) => <p key={line}>• {line}</p>) : <p className="muted">Nothing significant behind this one.</p>}
              </div>
            );
          })()}
        </div>
      )}
      <p className="fineprint muted">Totals from the NWS forecast; they change as the storm nears. Tap a risk for its reasons.</p>
    </WeatherCard>
  );
}

// ---------- recap ----------

function RecapCard({ recap, outages, f, today, timeZone, id }: {
  recap: ReturnType<typeof buildRecap> & object;
  outages: OutageResponse | null;
  f: Formatter;
  today: string;
  timeZone: string | null;
  id?: string;
}) {
  const sentence = recapSentence(recap, f);
  const snowy = recap.actualSnowCm >= 0.5 || recap.forecastSnowCm >= 0.5;
  const rainy = recap.actualRainMm > 0 || recap.forecastRainMm > 0 || !snowy;
  const hours = recap.hours.filter((h) => !Number.isNaN(h.actualRainMm));
  return (
    <WeatherCard id={id} title="" className="storm2-card s2v s2v-recap">
      <div className="s2v-head">
        <div>
          <h3 className="card-title s2v-title">Storm passed</h3>
          {recap.fromWall && recap.toWall && (
            <div className="s2v-products"><span className="s2v-chip">
              {wallLabel(recap.fromWall, today)} → {wallLabel(recap.toWall, today)}
            </span></div>
          )}
        </div>
        <div className="s2v-count"><b>how it went</b><span>still shown for a day</span></div>
      </div>
      <div className="s2v-stats">
        {rainy && <Stat label="Rain, actual" value={amountTile(f.precipitation(recap.actualRainMm))} sub={`forecast ${f.precipitation(recap.forecastRainMm)}`} />}
        {snowy && (
          <Stat
            label="Snow, actual"
            value={amountTile(f.snow(recap.actualSnowCm))}
            sub={recap.forecastSnowCm >= 0.5 ? `forecast ${f.snow(recap.forecastSnowCm)}` : "from the analysis hours"}
          />
        )}
        <Stat
          label="Gusts hit"
          value={gustTile(f, recap.actualGustKph)}
          sub={recap.gustiestAt ? `around ${wallLabel(recap.gustiestAt, today)}` : null}
        />
        <Stat label="Measured" value={hoursTile(hours.length)} sub={recap.complete ? "all of the window" : "series stopped early"} />
      </div>
      <StormCurve hours={hours.map((h) => ({
        start: h.start, precipMm: h.actualRainMm + h.actualSnowCm / 10, snowCm: h.actualSnowCm,
        iceMm: null, windGustKph: h.actualGustKph,
      } as unknown as HourPeriod))} span={null} nowWall={nowWallMs(timeZone)} today={today} f={f} actual />
      {sentence && <p className="s2v-oneline">{sentence}</p>}
      <OutageLine outages={outages} />
      <p className="fineprint muted">Past hours are Open-Meteo model analysis — estimates of what fell, not station logs. Tap refresh for the latest.</p>
    </WeatherCard>
  );
}

// ---------- pieces ----------

type ChipId = "school" | "stores" | "drive" | "outage" | "flood";

interface Meter {
  key: ChipId; name: string; verdict: string; color: string; score: number; why: string[];
}

/** Drive has no 0–100 score; map the ladder to bar lengths (design choice, web-only visual). */
const DRIVE_SCORE: Record<string, number> = { WATCH: 25, CAUTION: 45, POOR: 65, STAY_HOME: 85 };

/** How far ahead the countdown's "winding down" label replaces "in X h". */
const STORM_TRIGGER_WINDOW_H = 40;

/** Rain as liquid not already counted in the snow/ice bars — the phone's StormV2.kt rainOf. */
function rainOf(h: HourPeriod): number {
  if ((h.snowCm ?? 0) >= 0.05 || (h.iceMm ?? 0) >= 0.05) return 0;
  return h.precipMm ?? 0;
}

/** Data-derived phase sentences for "What to expect" — never invented meteorology. */
function expectLines(
  hours: HourPeriod[], span: { fromWall: string; toWall: string } | null, f: Formatter, today: string,
  liquid: (h: HourPeriod) => number,
): { when: string; text: string }[] {
  if (hours.length === 0 || !span) return [];
  const first = hours[0];
  const peak = hours.reduce((best, h) => ((h.precipMm ?? 0) > (best.precipMm ?? 0) ? h : best), hours[0]);
  const lastHeavy = [...hours].reverse().find((h) => liquid(h) >= 1 || (h.windGustKph ?? 0) >= 40) ?? hours[hours.length - 1];
  const gustAt = (h: HourPeriod) => (h.windGustKph != null ? ` gusting ${f.windSpeed(h.windGustKph)}` : "");
  const lines: { when: string; text: string }[] = [];
  lines.push({
    when: wallLabel(first.start, today),
    text: `${/snow/i.test(first.text ?? "") || (first.snowCm ?? 0) > 0 ? "Snow" : "Rain"} arrives${gustAt(first)}.`,
  });
  if (peak !== first) {
    lines.push({
      when: wallLabel(peak.start, today),
      text: `Heaviest hour: ${f.precipitation(peak.precipMm ?? 0)}${peak.snowCm ? ` (incl. ${f.snow(peak.snowCm)} snow)` : ""}${gustAt(peak)}.`,
    });
  }
  if (lastHeavy !== first && lastHeavy !== peak) {
    lines.push({ when: wallLabel(lastHeavy.start, today), text: "The strong band ends; things ease from here." });
  }
  return lines.slice(0, 3);
}

/** "Today 7 PM" / "Tomorrow 6 AM" / "Fri 6 AM" (the phone wraps the same instants in time.smart). */
function wallLabel(wall: string, today: string): string {
  return `${dayName(wall.slice(0, 10), today)} ${hourLabel(wall)}`;
}

/**
 * The A2 chart: one SVG, preserveAspectRatio=none — stacked per-hour bars (snow/rain/ice,
 * each hazard scaled to its own strongest hour like the phone's StormTimeline) under a
 * continuous gust curve, with begin/end flag lines and the now marker; HTML labels below.
 */
function StormCurve({ hours, span, nowWall, today, f, actual = false }: {
  hours: HourPeriod[];
  span: { fromWall: string; toWall: string } | null;
  nowWall: number;
  today: string;
  f: Formatter;
  actual?: boolean;
}) {
  const [focusIdx, setFocusIdx] = useState<number | null>(null); // keyboard-selected hour (below)
  if (hours.length === 0) return null;
  const n = hours.length;
  const maxSnow = Math.max(...hours.map((h) => h.snowCm ?? 0), 0);
  const maxRain = Math.max(...hours.map(rainOf), 0);
  const maxIce = Math.max(...hours.map((h) => h.iceMm ?? 0), 0);
  const maxGust = Math.max(...hours.map((h) => h.windGustKph ?? 0), 40);
  // Owner 2026-12-28: the curve needed units and detail on hover. The legend names the units
  // ("rain in/h", "gusts mph"), the chart's top corners print the tallest bar's and the line's
  // peak values, and each hour carries a full-height hover column with that hour's exact
  // numbers — the app's existing tooltip idiom (the hourly rail), no click required.
  const pu = f.precipUnit();
  const su = f.snowUnit();
  const wu = f.windUnit();
  // Keyboard reach for the per-hour details: the plot is one tab stop; ←/→ (Home/End) step
  // through the hours, the focused column lights up and its numbers read out below.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const cur = focusIdx ?? -1;
    const next = e.key === "ArrowRight" ? Math.min(cur + 1, n - 1)
      : e.key === "ArrowLeft" ? Math.max(cur <= 0 ? 0 : cur - 1, 0)
        : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (next == null) return;
    e.preventDefault();
    setFocusIdx(next);
  };
  const bw = 100 / n;
  const barH = (v: number, max: number) => (v <= 0 || max <= 0 ? 0 : Math.min((v / max) * 88, 88));
  const cx = (i: number) => bw * i + bw / 2;
  const gustY = (g: number) => 96 - (g / maxGust) * 80;
  const line = hours.map((h, i) => `${i ? "L" : "M"}${cx(i).toFixed(2)} ${gustY(h.windGustKph ?? 0).toFixed(1)}`).join(" ");
  const first = wallMs(hours[0].start);
  const last = wallMs(hours[n - 1].start) + 3_600_000;
  const nowPct = Math.min(Math.max(((nowWall - first) / (last - first)) * 100, 0), 100);
  const flagX = (wall: string) => ((wallMs(wall) - first) / (last - first)) * 100;
  const beginX = span ? flagX(span.fromWall) : null;
  const endX = span ? flagX(span.toWall) : null;
  const hourTip = (h: HourPeriod) => {
    const parts = [`${dayName(h.start.slice(0, 10), today)} ${hourLabel(h.start)}`];
    if ((h.snowCm ?? 0) > 0) parts.push(`snow ${f.snow(h.snowCm ?? 0)}`);
    if (rainOf(h) > 0) parts.push(`rain ${f.precipitation(rainOf(h))}`);
    if ((h.iceMm ?? 0) > 0) parts.push(`ice ${f.precipitation(h.iceMm ?? 0)}`);
    if (parts.length === 1) parts.push(actual ? "dry, as measured" : "dry");
    if (h.windGustKph != null) parts.push(`gusts ${f.windSpeed(h.windGustKph)}`);
    else if (h.windSpeedKph != null) parts.push(`wind ${f.windSpeed(h.windSpeedKph)}`);
    return parts.join(" · ");
  };
  return (
    <div className="s2v-chart">
      <div className="s2v-legend muted">
        {maxSnow > 0 && <span><i style={{ background: STORM_ICON_COLORS.snow }} />snow ({su})</span>}
        {maxRain > 0 && <span><i style={{ background: STORM_ICON_COLORS.rain }} />{actual ? "rain, actual" : "rain"} ({pu}/h)</span>}
        {maxIce > 0 && <span><i style={{ background: STORM_ICON_COLORS.ice }} />ice ({pu})</span>}
        <span><i className="s2v-linekey" />gusts ({wu})</span>
      </div>
      <div
        className="s2v-plot"
        tabIndex={0}
        role="group"
        aria-label={`Hourly storm ${actual ? "observations" : "forecast"} for ${n} hours. Peak hour ${f.precipitation(maxRain)} of rain; gusts to ${f.windSpeed(maxGust)}. Use the left and right arrow keys to read each hour.`}
        onKeyDown={onKey}
        onBlur={() => setFocusIdx(null)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="s2v-svg" aria-hidden="true">
          {hours.map((h, i) => {
            const x = (bw * i + Math.min(2, bw * 0.18)).toFixed(2);
            const w = (bw - Math.min(4, bw * 0.36)).toFixed(2);
            const hs = barH(h.snowCm ?? 0, maxSnow);
            const hr = barH(rainOf(h), maxRain);
            const hi = barH(h.iceMm ?? 0, maxIce);
            let y = 96 - hs - hr - hi;
            const segs: ReactNode[] = [];
            if (hs > 0) { segs.push(<rect key="s" x={x} y={y.toFixed(1)} width={w} height={hs.toFixed(1)} fill={STORM_ICON_COLORS.snow} />); y += hs; }
            if (hr > 0) { segs.push(<rect key="r" x={x} y={y.toFixed(1)} width={w} height={hr.toFixed(1)} fill={STORM_ICON_COLORS.rain} />); y += hr; }
            if (hi > 0) segs.push(<rect key="i" x={x} y={y.toFixed(1)} width={w} height={hi.toFixed(1)} fill={STORM_ICON_COLORS.ice} />);
            // Full-height hover target for the hour, under the marks but above nothing: drawn
            // first per group so bars stay visible; the :hover wash lights the column.
            segs.unshift(<rect key="hit" className={`s2v-hit${focusIdx === i ? " active" : ""}`} x={(bw * i).toFixed(2)} y="0" width={bw.toFixed(2)} height="96" fill="transparent"><title>{hourTip(h)}</title></rect>);
            return <g key={h.start}>{segs}</g>;
          })}
          <path d={line} fill="none" stroke="#F97316" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" pointerEvents="none" />
          {beginX != null && beginX >= 0 && beginX <= 100 && <line x1={beginX} y1="0" x2={beginX} y2="96" stroke="var(--outline)" strokeDasharray="2 3" strokeWidth="0.5" pointerEvents="none" />}
          {endX != null && endX >= 0 && endX <= 100 && <line x1={endX} y1="0" x2={endX} y2="96" stroke="var(--outline)" strokeDasharray="2 3" strokeWidth="0.5" pointerEvents="none" />}
          <line x1={nowPct} y1="0" x2={nowPct} y2="96" stroke="var(--on-surface)" strokeWidth="0.6" opacity="0.55" pointerEvents="none" />
        </svg>
        {maxRain > 0 && <span className="s2v-ax s2v-ax-rain" aria-hidden="true">{rateLabel(f, maxRain)}</span>}
        <span className="s2v-ax s2v-ax-gust" aria-hidden="true">{f.windNumber(maxGust)} {wu}</span>
      </div>
      <p className="s2v-tip fineprint muted" aria-live="polite">{focusIdx != null && hours[focusIdx] ? hourTip(hours[focusIdx]) : ""}</p>
      <div className="s2v-times">
        {hours.map((h, i) => {
          const date = h.start.slice(0, 10);
          const newDay = i > 0 && date !== hours[i - 1].start.slice(0, 10);
          const lab = newDay ? dayName(date, today).toUpperCase() : Number(h.start.slice(11, 13)) % 6 === 0 ? hourLabel(h.start) : "";
          return <span key={h.start} className={newDay ? "new-day" : undefined}>{lab}</span>;
        })}
      </div>
    </div>
  );
}

/** The live utility row (/api/outages). Unsupported feed → no row, no placeholder. */
function OutageLine({ outages }: { outages: OutageResponse | null | undefined }) {
  if (!outages?.supported || outages.customersOut == null) return null;
  const total = outages.customersTotal;
  const pct = outages.percent != null && outages.percent > 0 ? ` (${outages.percent < 0.1 ? "<0.1" : outages.percent.toFixed(1)}%)`
    : total && outages.customersOut > 0 && total > 0 ? ` (${((outages.customersOut / total) * 100).toFixed(1)}%)` : "";
  const nearby = (outages.nearby ?? []).filter((r) => r.customersOut >= 50).slice(0, 2)
    .map((r) => `${r.name} ${r.customersOut.toLocaleString()}`).join(" · ");
  return (
    <div className="s2v-live" role="status">
      <span className={`s2v-dot ${outages.customersOut > 0 ? "on" : ""}`} />
      <span>
        <b>{outages.utility}{outages.town ? ` · ${outages.town}` : ""}</b>
        {" — "}<b>{outages.customersOut.toLocaleString()}</b> out{total ? ` of ~${total.toLocaleString()}` : ""}{pct}
        {nearby ? ` · around you: ${nearby}` : ""}
      </span>
      <span className="s2v-ltag">utility feed</span>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string | TileValue; sub: string | null }) {
  const tile = typeof value === "string" ? { value, unit: null } : value;
  return (
    <div className="s2v-stat">
      <div className="s2v-l">{label}</div>
      <div className="s2v-v">{tile.value}{tile.unit && <em>{tile.unit}</em>}</div>
      {sub && <div className="s2v-s">{sub}</div>}
    </div>
  );
}

/** Chip backgrounds: the phone's Surface(color.copy(alpha)) over the card. */
const tint = (color: string, alpha: number) => `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;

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
