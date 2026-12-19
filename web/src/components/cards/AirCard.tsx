import type { AirResponse } from "../../lib/types";
import { aqiCategory, aqiColor, uvColor } from "../../lib/theme";
import { clock, dayName } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";

/**
 * Air & UV glance card: today's AQI with PM2.5/ozone parts, the five-day bars, and the UV spark —
 * the mobile AirSections.kt pair compressed into one rail card, using the endpoint's hourly
 * us_aqi/uv_index series.
 */
export function AirCard({ air }: { air: AirResponse }) {
  const days = air.daily.slice(0, 5);
  const today = days[0]?.date ?? "";
  return (
    <WeatherCard title="Air & UV">
      {air.current?.usAqi != null && (
        <p className="air-now">
          <b style={{ color: aqiColor(air.current.usAqi) }}>{air.current.usAqi}</b>{" "}
          <span>{aqiCategory(air.current.usAqi)}</span>
          <span className="muted fineprint block">
            PM2.5 {air.current.pm25Aqi ?? "—"} · Ozone {air.current.ozoneAqi ?? "—"} · {air.source.toUpperCase()}
          </span>
        </p>
      )}
      {days.map((d) => (
        <div key={d.date} className="aqi-row">
          <span className="aqi-day">{dayName(d.date, today)}</span>
          <span className="aqi-track" aria-hidden="true">
            <i
              className="aqi-fill"
              style={{
                width: `${Math.min(Math.max((d.usAqi ?? 0) / 200, 0.04), 1) * 100}%`,
                backgroundColor: d.usAqi != null ? aqiColor(d.usAqi) : "var(--outline)",
              }}
            />
          </span>
          <span className="aqi-value">{d.usAqi ?? "—"}</span>
        </div>
      ))}
      <UvSpark air={air} />
    </WeatherCard>
  );
}

/** The hourly UV sparkline (the mobile UvSection), next ~24 hours. */
function UvSpark({ air }: { air: AirResponse }) {
  const points = air.hourly.uvIndex
    .map((uv, i) => ({ uv, time: air.hourly.time[i] }))
    .filter((p): p is { uv: number; time: string } => p.uv != null && p.time != null)
    .slice(0, 24);
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.uv));
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (uv: number) => 30 - (uv / max) * 26;
  return (
    <div className="uv-block">
      <svg viewBox="0 0 100 32" className="uv-spark" role="img"
        aria-label={`UV index for the next ${points.length} hours, peak ${max.toFixed(1)}`}>
        {points.slice(1).map((p, i) => (
          <line
            key={i}
            x1={x(i)} y1={y(points[i].uv)} x2={x(i + 1)} y2={y(p.uv)}
            stroke={uvColor(Math.max(points[i].uv, p.uv))} strokeWidth={2} strokeLinecap="round"
          />
        ))}
        {points.map((p, i) => (p.uv >= max - 0.01 ? <circle key={`pk${i}`} cx={x(i)} cy={y(p.uv)} r={2} fill={uvColor(p.uv)} /> : null))}
      </svg>
      <div className="uv-labels muted fineprint">
        <span>{clock(points[0].time)}</span>
        <span>Peak {max.toFixed(1)} · {uvLabel(max)}</span>
        <span>{clock(points[points.length - 1].time)}</span>
      </div>
    </div>
  );
}

/** AirSections.kt UV level names. */
export const uvLabel = (uv: number) =>
  uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";
