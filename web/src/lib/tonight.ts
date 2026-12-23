// Tonight digest — the sentences the tonight push notification composes, ported from core's
// outlook/Tonight.kt (TonightDigest.write): everything worth doing before bed, and NOTHING when
// nothing is (no notification). Order mirrors the Kotlin: storm → frost → pipes → black ice →
// aurora. The laundry line is skipped on purpose — the web never tracks laundry-queue state
// (storage the service worker can't share); it stays a phone-only item like the brief says.
//
// WHY this file is split into facts + sentences: public/sw.js (a plain script — no bundler, no
// TS) needs the same sentences, so tonightSentences() is pure templates over precomputed facts,
// and the sw keeps a compact inline copy of BOTH this sentence engine and (a simplified port of)
// the facts computation. test/tonight.test.mjs loads both implementations and asserts they render
// the same strings for the same facts, and the same notification for the same fixture slices —
// wording drift between app and worker fails CI. Change the templates here and in sw.js together.

import type { AuroraBand, ForecastResponse, HistoryResponse, WeatherAlertItem } from "./types";
import { auroraOutlook, VIEW_LABELS, viewRank } from "./aurora";
import { estimateMorningIce, estimatePipes, estimateOutage, OUTAGE_LABELS, snowOnGround, levelRank } from "./hazards";
import { addDays, wallToEpoch } from "./time";
import type { Formatter } from "./units";
import type { OutageLevel } from "./hazards";

/** What Tonight.kt checks, reduced to the numbers its templates slot in. */
export interface TonightFacts {
  /** StormTotals.find: the event title + start (epoch ms) when it starts before tomorrow 9 AM. */
  storm: { title: string; startMs: number } | null;
  /** low ≤ 0.5 °C over tonight's hours (Tonight.kt's own frost test). */
  frostLowC: number | null;
  /** Today's PipeFreeze level when it reaches HIGH (the Kotlin's `level >= OutageLevel.HIGH`). */
  pipeLevel: OutageLevel | null;
  /** Tomorrow morning's black ice (MorningIceEstimator): the Kotlin's `Black ice {label} by morning.` */
  blackIce: "possible" | "likely" | null;
  /** Tonight's aurora night at CAMERA or better with under 85% cloud (AuroraAdvisor.report). */
  aurora: { peakAtMs: number | null; view: keyof typeof VIEW_LABELS } | null;
}

/**
 * TonightDigest.write, client-side. The slices are the contract responses; lat/lon come from the
 * poke's deep link; zone from the forecast response (docs envelope). nowMs injectable for tests.
 */
export function tonightFacts(
  fc: Pick<ForecastResponse, "timeZone" | "hourly" | "daily">,
  alerts: WeatherAlertItem[],
  bands: AuroraBand[] | null,
  history: HistoryResponse | null,
  lat: number | null,
  lon: number | null,
  nowMs = Date.now(),
): TonightFacts {
  const zone = fc.timeZone || null;
  const today = fc.daily[0]?.date;
  if (!today) return { storm: null, frostLowC: null, pipeLevel: null, blackIce: null, aurora: null };
  const morning = wallToEpoch(`${addDays(today, 1)}T09:00`, zone);
  const night = fc.hourly
    .filter((h) => wallToEpoch(h.start, zone) > nowMs && wallToEpoch(h.start, zone) < morning && h.temperatureC != null);
  if (night.length === 0) return { storm: null, frostLowC: null, pipeLevel: null, blackIce: null, aurora: null };

  const full = tonightStorm(fc.hourly, nowMs, zone);
  // Tonight.kt: the line only when the storm starts before tomorrow morning.
  const storm = full && full.startMs < morning ? full : null;

  const low = Math.min(...night.map((h) => h.temperatureC as number));

  const todayDay = fc.daily[0];
  const outage = estimateOutage(todayDay, alerts, zone);
  const pipes = estimatePipes(todayDay, fc.hourly, outage);
  const pipeLevel = pipes && levelRank[pipes.level] >= levelRank.HIGH ? pipes.level : null;

  const tomorrow = fc.daily.find((d) => d.date === addDays(today, 1)) ?? null;
  const ice = tomorrow
    ? estimateMorningIce(tomorrow, todayDay, fc.hourly, zone, snowOnGround(tomorrow.date, history, fc.daily), nowMs)
    : null;
  const blackIce = ice?.blackIce ?? null;
  // Core's 2026-12-26 gate: frost earns the line when the estimator says LIKELY or the freeze
  // is hard (≤ -2 °C), not every 32-33 °F clear night.
  const frostLowC = (ice?.frost === "likely" || low <= -2.0) ? low : null;

  let aurora: TonightFacts["aurora"] = null;
  if (bands && bands.length > 0 && lat != null && lon != null) {
    const tonight = auroraOutlook(bands, fc.daily, fc.hourly, lat, lon, zone, nowMs)
      .nights.find((n) => n.date === today);
    if (tonight && viewRank[tonight.view] >= viewRank.CAMERA && (tonight.cloudPercent ?? 0) < 85) {
      aurora = { peakAtMs: tonight.peakAtMs, view: tonight.view };
    }
  }

  return { storm, frostLowC, pipeLevel, blackIce, aurora };
}

/**
 * StormTotals.find (hourly branch) trimmed to what Tonight asks: the first significant event
 * ahead, its title and start. Thresholds and wording verbatim: wet hours regroup across gaps up
 * to 6 h; significant = ≥50 mm snow / ≥2.5 mm ice / ≥25 mm rain; titleFor picks the name.
 * tonightFacts then keeps the Kotlin's gate: the line only lands when the storm starts before
 * tomorrow 9 AM ([morningMs]).
 */
export function tonightStorm(
  hours: { start: string; precipMm: number | null; snowCm: number | null; iceMm: number | null }[],
  nowMs: number,
  zone: string | null,
): { title: string; startMs: number } | null {
  const future = [...hours]
    .map((h) => ({ ...h, ms: wallToEpoch(h.start, zone) }))
    .filter((h) => h.ms + 3_600_000 > nowMs)
    .sort((a, b) => a.ms - b.ms);
  if (future.length === 0) return null;
  const wet = (h: (typeof future)[number]) =>
    (h.precipMm ?? 0) > 0.05 || (h.snowCm ?? 0) * 10 > 0.5 || (h.iceMm ?? 0) > 0.05;
  let i = 0;
  while (i < future.length) {
    if (!wet(future[i])) { i++; continue; }
    let last = i;
    for (let j = i + 1; j < future.length && (future[j].ms - future[last].ms) / 3_600_000 <= 6; j++) {
      if (wet(future[j])) last = j;
    }
    const event = future.slice(i, last + 1);
    const snow = event.reduce((s, h) => s + (h.snowCm ?? 0) * 10, 0); // cm → the Kotlin's mm
    const ice = event.reduce((s, h) => s + (h.iceMm ?? 0), 0);
    const rain = event.filter((h) => (h.snowCm ?? 0) < 0.05 && (h.iceMm ?? 0) < 0.05)
      .reduce((s, h) => s + (h.precipMm ?? 0), 0);
    if (snow >= 50 || ice >= 2.5 || rain >= 25) {
      const mix = (ice >= 2.5 && snow < 50) || (snow > 0 && (rain >= 5 || ice > 0));
      const kind = mix ? "MIX" : snow >= 25 ? "SNOW" : "RAIN";
      const title =
        ice >= 6.35 ? "Ice storm"
          : kind === "MIX" ? "Winter storm"
            : kind === "SNOW" && snow >= 150 ? "Major snowstorm"
              : kind === "SNOW" ? "Snowstorm"
                : rain >= 50 ? "Heavy rain storm"
                  : "Soaking rain";
      return { title, startMs: event[0].ms };
    }
    i = last + 1;
  }
  return null;
}

/**
 * The sentence engine — templates verbatim from Tonight.kt (frost keeps the non-garden wording,
 * the web has no garden toggle in the worker path; garden:true matches the Kotlin's other branch).
 * `f` is the platform temperature formatter and `hour` renders an instant in the place's zone,
 * exactly how the Kotlin's UnitFormatter + hour lambda slot numbers in.
 */
export function tonightSentences(
  facts: TonightFacts,
  f: Pick<Formatter, "temperature"> | { temperature(c: number): string },
  hour: (epochMs: number) => string,
  opts: { garden?: boolean } = {},
): string[] {
  const lines: string[] = [];
  if (facts.storm) lines.push(`${facts.storm.title} starts around ${hour(facts.storm.startMs)}.`);
  if (facts.frostLowC != null) {
    lines.push(opts.garden
      ? `Frost tonight (low ${f.temperature(facts.frostLowC)}): cover tender plants.`
      : `Frost tonight, low ${f.temperature(facts.frostLowC)}.`);
  }
  if (facts.pipeLevel) {
    lines.push(`Frozen pipe risk is ${OUTAGE_LABELS[facts.pipeLevel].toLowerCase()}: drip faucets and open sink cabinets.`);
  }
  if (facts.blackIce) lines.push(`Black ice ${facts.blackIce} by morning.`);
  if (facts.aurora) {
    lines.push("Northern lights possible" +
      (facts.aurora.peakAtMs != null ? ` around ${hour(facts.aurora.peakAtMs)}` : "") +
      ` (${VIEW_LABELS[facts.aurora.view].toLowerCase()}).`);
  }
  return lines;
}
