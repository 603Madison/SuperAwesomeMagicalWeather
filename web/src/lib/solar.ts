// Port of core/.../util/Solar.kt (the low-precision Astronomical Almanac algorithm the mobile app
// uses for day/night styling). The Radar page's satellite AUTO rule needs it exactly where the
// phone calls Solar.isDaylight at the map center (core/.../radar/Radar.kt SatelliteImagery.resolve).

/** Solar.kt HORIZON_DEG: refraction + solar disc radius. */
const HORIZON_DEG = -0.833;

const toRadians = (d: number) => (d * Math.PI) / 180;
const toDegrees = (r: number) => (r * 180) / Math.PI;
const normalizeDegrees = (d: number) => ((d % 360) + 360) % 360;
const normalize = (x: number, base: number) => ((x % base) + base) % base;

/** Solar.elevationDegrees — degrees above the idealised horizon at one instant. */
export function solarElevationDegrees(lat: number, lon: number, at: Date): number {
  const jd = at.getTime() / 86_400_000 + 2_440_587.5;
  const n = jd - 2_451_545.0;
  const meanLongitude = normalizeDegrees(280.46 + 0.9856474 * n);
  const meanAnomaly = toRadians(normalizeDegrees(357.528 + 0.9856003 * n));
  const eclipticLongitude = toRadians(
    meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly),
  );
  const obliquity = toRadians(23.439 - 0.0000004 * n);
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(eclipticLongitude), Math.cos(eclipticLongitude));
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude));
  const gmstHours = normalize(18.697374558 + 24.06570982441908 * n, 24.0);
  const hourAngle = toRadians(gmstHours * 15.0 + lon) - rightAscension;
  const latRad = toRadians(lat);
  const elevation = Math.asin(
    Math.sin(latRad) * Math.sin(declination) + Math.cos(latRad) * Math.cos(declination) * Math.cos(hourAngle),
  );
  return toDegrees(elevation);
}

/** Solar.isDaylight. */
export const isDaylight = (lat: number, lon: number, at: Date): boolean =>
  solarElevationDegrees(lat, lon, at) > HORIZON_DEG;
