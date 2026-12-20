import { WeatherCard } from "./WeatherCard";
import { clock } from "../lib/time";

interface SunArcProps {
  /** Wall-clock strings from the daily period: "2026-12-18T07:24". */
  sunrise: string | null;
  sunset: string | null;
  /** Minutes since local midnight at the place (nowMinutesInZone). */
  nowMinutes: number;
}

/**
 * Dashed arc from sunrise to sunset with the traveled portion solid and a sun disc at the
 * current position, computed from local time between the two (the mobile SunCard idea).
 */
export function SunArc({ sunrise, sunset, nowMinutes }: SunArcProps) {
  if (!sunrise || !sunset) return null;
  const rise = wall(sunrise);
  const set = wall(sunset);
  const day = Math.max(set - rise, 1);
  const progress = Math.min(Math.max((nowMinutes - rise) / day, 0), 1);
  const up = nowMinutes >= rise && nowMinutes <= set;
  const point = (t: number) => ({ x: 50 - 45 * Math.cos(Math.PI * t), y: 46 - 38 * Math.sin(Math.PI * t) });
  // Sampled polyline: simplest faithful "portion traveled so far" over an elliptical arc.
  const traveled = Array.from({ length: 25 }, (_, i) => point((progress * i) / 24));
  return (
    <WeatherCard title="Sun" id="glance-sun">
      <svg viewBox="0 0 100 54" className="sun-arc" role="img"
        aria-label={`Sunrise ${clock(sunrise)}, sunset ${clock(sunset)}, ${up ? "daytime" : "night"}`}>
        <path d="M5 46 A45 38 0 0 1 95 46" fill="none" stroke="var(--outline)" strokeWidth={1.5} strokeDasharray="3 4" />
        {up && (
          <>
            <polyline
              points={traveled.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
              fill="none" stroke="var(--primary)" strokeWidth={2.5} strokeLinecap="round"
            />
            <circle cx={point(progress).x} cy={point(progress).y} r={4.5} fill="var(--tertiary)" stroke="var(--container)" strokeWidth={1} />
          </>
        )}
      </svg>
      <div className="sun-times">
        <span>↑ {clock(sunrise)}</span>
        <span>{up ? `Daylight left ${formatHours(Math.max(day - (nowMinutes - rise), 0))}` : `Day length ${formatHours(day)}`}</span>
        <span>↓ {clock(sunset)}</span>
      </div>
    </WeatherCard>
  );
}

const wall = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));

function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}
