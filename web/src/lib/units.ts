// Unit formatting, ported from the mobile core/.../model/Units.kt + util/.../Formatters.kt: the
// data is metric everywhere (the server contract), US units are a display choice stored in
// localStorage.

export type UnitSystem = "us" | "metric";

export const cToF = (c: number) => (c * 9) / 5 + 32;
export const fToC = (f: number) => ((f - 32) * 5) / 9;
export const kphToMph = (kph: number) => kph / 1.609344;
export const hpaToInHg = (hpa: number) => hpa / 33.8638866667;
export const mmToInches = (mm: number) => mm / 25.4;
export const kmToMiles = (km: number) => km / 1.609344;
/** /api/rivers sends discharge in m³/s; USGS's own unit (and the US display) is ft³/s. */
export const cmsToCfs = (cms: number) => cms * 35.3146667;
export const mToFt = (m: number) => m * 3.28084;

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** Units.kt compass(): the 16-point name for a wind direction in degrees. */
export function compass(degrees: number): string {
  const normalized = ((degrees % 360) + 360) % 360;
  return COMPASS[Math.round(normalized / 22.5) % 16];
}

/**
 * Units.feelsLikeC: NWS wind chill below ~10 °C with wind, NWS heat index above ~26.7 °C
 * with humidity; the server already sends feels-like, this is the fallback the mobile
 * "hourly estimate" path uses when a field is null.
 */
export function feelsLikeC(tempC: number, humidityFraction: number | null, windKph: number | null): number {
  const tempF = cToF(tempC);
  const windMph = windKph != null ? kphToMph(windKph) : 0;
  if (tempF <= 50 && windMph > 3) {
    const v = Math.pow(windMph, 0.16);
    return fToC(35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v);
  }
  const rh = humidityFraction != null ? humidityFraction * 100 : null;
  if (tempF >= 80 && rh != null) {
    let hi = -42.379 + 2.04901523 * tempF + 10.14333127 * rh - 0.22475541 * tempF * rh -
      0.00683783 * tempF * tempF - 0.05481717 * rh * rh + 0.00122874 * tempF * tempF * rh +
      0.00085282 * tempF * rh * rh - 0.00000199 * tempF * tempF * rh * rh;
    if (rh < 13 && tempF >= 80 && tempF <= 112) {
      hi -= ((13 - rh) / 4) * Math.sqrt((17 - Math.abs(tempF - 95)) / 17);
    } else if (rh > 85 && tempF >= 80 && tempF <= 87) {
      hi += ((rh - 85) / 10) * ((87 - tempF) / 5);
    }
    return fToC(hi);
  }
  return tempC;
}

const DASH = "—";

export class Formatter {
  constructor(public units: UnitSystem) {}

  private imperial() {
    return this.units === "us";
  }

  temperature(c: number | null | undefined): string {
    if (c == null) return DASH;
    return `${Math.round(this.imperial() ? cToF(c) : c)}°`;
  }

  /** The bare number, for lines that append their own unit ("Wind 12 mph"). */
  windNumber(kph: number | null | undefined): string {
    if (kph == null) return DASH;
    return String(Math.round(this.imperial() ? kphToMph(kph) : kph));
  }

  windUnit(): string {
    return this.imperial() ? "mph" : "km/h";
  }

  windSpeed(kph: number | null | undefined): string {
    if (kph == null) return DASH;
    return `${this.windNumber(kph)} ${this.windUnit()}`;
  }

  /** Units.kt-style "NW 12 mph" (the direction the wind comes from). */
  wind(kph: number, direction: number | null | undefined): string {
    const dir = direction != null ? `${compass(direction)} ` : "";
    return `${dir}${this.windSpeed(kph)}`;
  }

  pressure(hpa: number | null | undefined): string {
    if (hpa == null) return DASH;
    return this.imperial() ? `${hpaToInHg(hpa).toFixed(2)} inHg` : `${Math.round(hpa)} hPa`;
  }

  visibility(km: number | null | undefined): string {
    if (km == null) return DASH;
    return this.imperial() ? `${kmToMiles(km).toFixed(1)} mi` : `${km.toFixed(1)} km`;
  }

  distance(km: number): string {
    return this.imperial() ? `${kmToMiles(km).toFixed(1)} mi` : `${km.toFixed(1)} km`;
  }

  precipitation(mm: number | null | undefined): string {
    if (mm == null) return DASH;
    return this.imperial() ? `${mmToInches(mm).toFixed(2)} in` : `${mm.toFixed(1)} mm`;
  }

  /** The bare precipitation number, for tiles that set the unit apart ("0.30" + "in/h"). */
  precipNumber(mm: number | null | undefined): string {
    if (mm == null) return DASH;
    return this.imperial() ? mmToInches(mm).toFixed(2) : mm.toFixed(1);
  }

  /** The unit precipitation() prints: "in" or "mm". */
  precipUnit(): string {
    return this.imperial() ? "in" : "mm";
  }

  /** The unit snow() prints: "in" or "cm". */
  snowUnit(): string {
    return this.imperial() ? "in" : "cm";
  }

  snow(cm: number | null | undefined): string {
    if (cm == null) return DASH;
    return this.imperial() ? `${mmToInches(cm * 10).toFixed(1)} in` : `${cm.toFixed(1)} cm`;
  }

  /** A 0..1 fraction from the API (humidity, sky cover) as a whole percentage. */
  percent(fraction: number | null | undefined): string {
    if (fraction == null) return DASH;
    return `${Math.round(fraction * 100)}%`;
  }

  /** Formatters.kt height(): tide and river stage, in the US shown as feet. */
  height(m: number | null | undefined): string {
    if (m == null) return DASH;
    return this.imperial() ? `${mToFt(m).toFixed(1)} ft` : `${m.toFixed(1)} m`;
  }

  /** Formatters.kt discharge(): river flow; the input is m³/s, US users see ft³/s. */
  dischargeCms(cms: number | null | undefined): string {
    if (cms == null) return DASH;
    return this.imperial() ? `${Math.round(cmsToCfs(cms)).toLocaleString()} ft³/s` : `${cms.toFixed(1)} m³/s`;
  }

  /** A temperature with an explicit unit, for lines like "Hot: feels like 96 °F" (Formatters.kt). */
  temperatureWithUnit(c: number | null | undefined): string {
    if (c == null) return DASH;
    return this.imperial() ? `${Math.round(cToF(c))} °F` : `${Math.round(c)} °C`;
  }
}
