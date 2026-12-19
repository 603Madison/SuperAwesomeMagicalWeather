// Garden glance card, from the mobile core/.../garden/Garden.kt rules the web can honor:
// frost nights (GardenAdvisor.frostNights: lows at or under 34 °F over the coming week,
// "A freeze" wording at ≤ −2 °C like Headline.frost) and GDD base 50 °F since March 1
// (GardenAdvisor.gdd's formula on daily highs/lows). Mobile's FrostClimate needs 30 years of
// NOAA climatology, which the web server doesn't proxy — so the growing-season start is
// approximated from the last observed freeze in /api/history, and the GDD sum covers only the
// window the history endpoint reaches (~60 days); the card says so.

import type { DayPeriod, HistoryResponse } from "./types";
import { cToF } from "./units";
import { todayDateInZone } from "./time";

export interface FrostNight {
  date: string;
  lowC: number;
  /** Garden.kt: 34 °F is a frost; Headline.kt: −2 °C is a freeze. */
  freeze: boolean;
}

export interface GardenReport {
  frostNights: FrostNight[];
  /** Last observed day with a freezing low (min ≤ 0 °C), for the "since" line; null without history. */
  lastObservedFreeze: string | null;
  /** Whether no frost is in the coming week and past freezes have stopped. */
  growingSeasonOn: boolean;
  /** Growing degree days (base 50 °F) accumulated over the observed history window. */
  gddBase50: number | null;
}

export function gardenReport(
  daily: DayPeriod[],
  history: HistoryResponse | null,
  timeZone: string | null | undefined,
): GardenReport | null {
  if (daily.length === 0) return null;
  const today = todayDateInZone(timeZone);
  const upcoming = daily.filter((d) => d.date >= today).slice(0, 7);
  // GardenAdvisor.frostNights: the coming week's lows at or under 34 °F (1.1 °C).
  const frostNights: FrostNight[] = upcoming
    .map((d) => ({ d, low: d.lowC }))
    .filter((x): x is { d: DayPeriod; low: number } => x.low != null && cToF(x.low) <= 34.0)
    .map(({ d, low }) => ({ date: d.date, lowC: low, freeze: low <= -2 }));

  const observed = (history?.days ?? []).filter((d) => d.date < today && d.minTC != null);
  const frozen = observed.filter((d) => (d.minTC as number) <= 0);
  const lastObservedFreeze = frozen.length ? frozen[frozen.length - 1].date : null;
  const month = Number(today.slice(5, 7));
  const growingSeasonOn = month >= 4 && month <= 10 && frostNights.length === 0 && observed.length >= 3;

  // GardenAdvisor.gdd: (max+min)/2 − 50, both clamped to 50–86 °F. Mobile demands ≥80 % of
  // March-to-today days; the web keeps whatever /api/history returned and labels the window.
  let gddBase50: number | null = null;
  const seasonDays = observed.filter((d) => d.date >= `${today.slice(0, 4)}-03-01` && month >= 4 && month <= 10);
  if (seasonDays.length >= 10) {
    gddBase50 = seasonDays.reduce((sum, d) => {
      if (d.maxTC == null || d.minTC == null) return sum;
      const hi = Math.min(Math.max(cToF(d.maxTC), 50), 86);
      const lo = Math.min(Math.max(cToF(d.minTC), 50), 86);
      return sum + (hi + lo) / 2 - 50;
    }, 0);
    if (!Number.isFinite(gddBase50)) gddBase50 = null;
  }
  return { frostNights, lastObservedFreeze, growingSeasonOn, gddBase50 };
}
