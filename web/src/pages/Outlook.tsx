import { useMemo } from "react";
import { activePlace, useSettings, useWeather } from "../lib/state";
import { aqiColor, uvColor } from "../lib/theme";
import { clock, dayName, instant } from "../lib/time";
import type { AirResponse, AuroraBand } from "../lib/types";
import { WeatherCard } from "../components/WeatherCard";
import { SunArc } from "../components/SunArc";

/**
 * The Outlook tab, from what our API serves: 4-day air quality bars, an hourly UV sparkline,
 * the aurora Kp strip with a visibility hint for this latitude, and the sun arc —
 * a subset of the mobile OutlookScreen limited to the endpoints the web server exposes.
 */
export function Outlook() {
  const air = useWeather((s) => s.air);
  const aurora = useWeather((s) => s.aurora);
  const forecast = useWeather((s) => s.forecast);
  const placeInfo = useWeather((s) => s.place);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const zone = placeInfo?.timeZone ?? null;
  const today = forecast?.daily[0] ?? null;
  const home = useMemo(() => activePlace({ places, active }), [places, active]);

  // Place-local minutes since midnight; refreshed with each fetch, not on a ticker.
  const nowMinutes = useMemo(() => {
    if (zone) {
      try {
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false,
        }).formatToParts(new Date());
        const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
        return get("hour") * 60 + get("minute");
      } catch {
        /* unknown zone id: browser clock below */
      }
    }
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }, [zone, fetchedAt]);

  return (
    <div className="stack">
      {air && <AirCard air={air} />}
      {air && <UvCard air={air} />}
      {aurora && <AuroraCard bands={aurora.bands} zone={zone} latitude={home?.lat ?? null} />}
      {today && <SunArc sunrise={today.sunrise} sunset={today.sunset} nowMinutes={nowMinutes} />}
      {!air && !aurora && <p className="muted pad">Outlook data isn't loaded yet. Pick a place on the Today tab.</p>}
    </div>
  );
}

/** Four days of US AQI, bars on the EPA scale with AirSections.kt colors. */
function AirCard({ air }: { air: AirResponse }) {
  const days = air.daily.slice(0, 4);
  return (
    <WeatherCard title="Air quality">
      {air.current?.usAqi != null && (
        <p>
          Now: <strong style={{ color: aqiColor(air.current.usAqi) }}>{air.current.usAqi}</strong>{" "}
          <span className="muted">PM2.5 {air.current.pm25Aqi ?? "—"} · Ozone {air.current.ozoneAqi ?? "—"} · {air.source.toUpperCase()}</span>
        </p>
      )}
      {days.map((d) => (
        <div key={d.date} className="aqi-row">
          <span className="aqi-day">{dayName(d.date, days[0]?.date ?? d.date)}</span>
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
    </WeatherCard>
  );
}

/** Hourly UV index for the next day, drawn as a segment sparkline in the UV level colors. */
function UvCard({ air }: { air: AirResponse }) {
  const points = air.hourly.uvIndex
    .map((uv, i) => ({ uv, time: air.hourly.time[i] }))
    .filter((p): p is { uv: number; time: string } => p.uv != null && p.time != null)
    .slice(0, 24);
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.uv));
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (uv: number) => 30 - (uv / max) * 26;
  return (
    <WeatherCard title="UV index">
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
        <span>Peak {max.toFixed(1)} · {labelFor(max)}</span>
        <span>{clock(points[points.length - 1].time)}</span>
      </div>
    </WeatherCard>
  );
}

const labelFor = (uv: number) =>
  uv < 3 ? "Low" : uv < 6 ? "Moderate" : uv < 8 ? "High" : uv < 11 ? "Very high" : "Extreme";

/**
 * The planetary K-index strip from /api/aurora with a visibility hint: as a rule of thumb the
 * auroral boundary sits near 67° − 2.5·Kp, so places at/above that latitude can see it.
 */
function AuroraCard({ bands, zone, latitude }: { bands: AuroraBand[]; zone: string | null; latitude: number | null }) {
  const steps = bands.slice(-16);
  if (steps.length === 0) return null;
  const best = steps.reduce((a, b) => (b.kp > a.kp ? b : a));
  const boundary = Math.round(67 - 2.5 * best.kp);
  const fromHere = latitude != null && Math.abs(latitude) >= boundary;
  return (
    <WeatherCard title="Aurora">
      <div className="kp-strip" role="img" aria-label={`Geomagnetic Kp index, peaking at ${best.kp.toFixed(1)}`}>
        {steps.map((b) => (
          <div key={b.timeTag} className="kp-bar-wrap" title={`${instant(b.timeTag, zone)} · Kp ${b.kp.toFixed(1)} (${b.kind})`}>
            <div className="kp-bar" style={{ height: `${(b.kp / 9) * 100}%`, backgroundColor: kpColor(b.kp) }} />
          </div>
        ))}
      </div>
      <p>
        Peak Kp {best.kp.toFixed(1)} <span className="muted">({best.kind}, {instant(best.timeTag, zone)})</span>
      </p>
      <p className="muted">
        {best.kp >= 5
          ? fromHere
            ? "Active — visible from here on clear dark skies after midnight."
            : `Active — the show reaches down to about ${boundary}° latitude, north of you.`
          : "Quiet — aurora is unlikely outside the far north."}
      </p>
      <p className="fineprint muted">NOAA SWPC planetary K-index forecast</p>
    </WeatherCard>
  );
}

const kpColor = (kp: number) => (kp >= 7 ? "#8E3FA0" : kp >= 5 ? "#D32F2F" : kp >= 4 ? "#EF7D1A" : "#3FA34D");
