import type { AirResponse } from "../../lib/types";
import { aqiCategory, aqiColor, uvColor } from "../../lib/theme";
import { clock, dayName } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

/**
 * Air & UV: today's AQI on a continuous 0–250 scale strip (the AirSections.kt category colors as
 * one ramp, ticks at the breakpoints, a dot where today sits), the five-day bars, and the UV
 * day-arc — next 24 h drawn as a filled curve with the peak called out.
 */
export function AirCard({ air }: { air: AirResponse }) {
  const days = air.daily.slice(0, 5);
  const today = days[0]?.date ?? "";
  return (
    <WeatherCard title="Air & UV" id="glance-air" action={<StaleNote slice="air" />}>
      {air.current?.usAqi != null && (
        <p className="air-now">
          <b style={{ color: aqiColor(air.current.usAqi) }}>{air.current.usAqi}</b>{" "}
          <span>{aqiCategory(air.current.usAqi)}</span>
          <span className="muted fineprint block">
            PM2.5 {air.current.pm25Aqi ?? "—"} · Ozone {air.current.ozoneAqi ?? "—"} · {air.source.toUpperCase()}
          </span>
        </p>
      )}
      {air.current?.usAqi != null && <AqiScale aqi={air.current.usAqi} />}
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
      <UvArc air={air} />
    </WeatherCard>
  );
}

/** The AQI ramp: 0–250 across, category stops at 50/100/150/200, today's reading marked. */
function AqiScale({ aqi }: { aqi: number }) {
  const pos = (v: number) => `${Math.min(Math.max(v, 0), 250) / 2.5}%`;
  return (
    <div className="aqi-scale" aria-hidden="true">
      <div
        className="aqi-scale-ramp"
        style={{
          background: `linear-gradient(90deg, #3FA34D 0 20%, #D4B000 20% 40%, #EF7D1A 40% 60%, #D32F2F 60% 80%, #8E3FA0 80% 100%)`,
        }}
      />
      <span className="aqi-scale-dot" style={{ left: pos(aqi), borderColor: aqiColor(aqi) }} title={`Now: AQI ${aqi}`} />
      {[50, 100, 150, 200].map((v) => (
        <span key={v} className="aqi-scale-tick" style={{ left: pos(v) }}>{v}</span>
      ))}
    </div>
  );
}

/** The hourly UV day-arc (the mobile UvSection), next ~24 hours, with the peak annotated. */
function UvArc({ air }: { air: AirResponse }) {
  const points = air.hourly.uvIndex
    .map((uv, i) => ({ uv, time: air.hourly.time[i] }))
    .filter((p): p is { uv: number; time: string } => p.uv != null && p.time != null)
    .slice(0, 24);
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.uv));
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (uv: number) => 40 - (uv / Math.max(max, 1)) * 34;
  const peakAt = points.findIndex((p) => p.uv >= max - 0.01);
  return (
    <div className="uv-block">
      <p className="uv-title muted fineprint">UV index · next {points.length} h</p>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="uv-spark" role="img"
        aria-label={`UV index for the next ${points.length} hours, peak ${max.toFixed(1)}`}>
        <defs>
          <linearGradient id="uv-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={uvColor(max)} stopOpacity="0.3" />
            <stop offset="100%" stopColor={uvColor(max)} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <polygon points={`0 40 ${points.map((p, i) => `${x(i).toFixed(1)} ${y(p.uv).toFixed(1)}`).join(" ")} 100 40`} fill="url(#uv-fill)" />
        {points.slice(1).map((p, i) => (
          <line
            key={i}
            x1={x(i)} y1={y(points[i].uv)} x2={x(i + 1)} y2={y(p.uv)}
            stroke={uvColor(Math.max(points[i].uv, p.uv))} strokeWidth={2.2} strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {peakAt >= 0 && (
          <line x1={x(peakAt)} y1={2} x2={x(peakAt)} y2={y(max)} stroke={uvColor(max)} strokeWidth={1} strokeDasharray="2 2" vectorEffect="non-scaling-stroke" opacity="0.7" />
        )}
      </svg>
      <div className="uv-labels muted fineprint">
        <span>{clock(points[0].time)}</span>
        <span style={{ color: uvColor(max), fontWeight: 600 }}>Peak {max.toFixed(1)} · {uvLabel(max)}</span>
        <span>{clock(points[points.length - 1].time)}</span>
      </div>
    </div>
  );
}

/** AirSections.kt UV level names. */
export const uvLabel = (uv: number) =>
  uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";
