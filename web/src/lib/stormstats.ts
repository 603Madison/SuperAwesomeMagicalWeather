import type { Formatter } from "./units";

/**
 * A storm-card stat tile's big number and its unit, kept apart so the card renders the unit
 * as its own (smaller) element. Every unit comes from the Formatter, so metric users see
 * km/h and mm/h and US users see mph and in/h — never a hardcoded label or a doubled mark.
 */
export interface TileValue {
  value: string;
  unit: string | null;
}

const NONE: TileValue = { value: "—", unit: null };

/** Peak gust: "45" + "mph" / "72" + "km/h". */
export function gustTile(f: Formatter, kph: number | null | undefined): TileValue {
  return kph == null ? NONE : { value: f.windNumber(kph), unit: f.windUnit() };
}

/** Heaviest hour: "0.30" + "in/h" / "7.6" + "mm/h"; below [minMm] there's no heavy hour to name. */
export function rateTile(f: Formatter, mm: number | null | undefined, minMm = 0.5): TileValue {
  return mm == null || mm < minMm ? NONE : { value: f.precipNumber(mm), unit: `${f.precipUnit()}/h` };
}

/** A count of hours: "14" + "h". */
export function hoursTile(hours: number): TileValue {
  return { value: String(hours), unit: "h" };
}

/** A whole amount whose formatter already carries its unit ("0.42 in"), split for the tile. */
export function amountTile(formatted: string): TileValue {
  const m = /^(.*\d)\s+(\S+)$/.exec(formatted);
  return m ? { value: m[1], unit: m[2] } : { value: formatted, unit: null };
}

/** The chart's top-corner peak rate label: "0.30 in/h" / "7.6 mm/h" (one unit mark, never ″in). */
export function rateLabel(f: Formatter, mm: number): string {
  return `${f.precipNumber(mm)} ${f.precipUnit()}/h`;
}
