import { useState } from "react";
import type { DayPeriod, IconSpec } from "../lib/types";
import type { Formatter } from "../lib/units";
import { clock, dayName } from "../lib/time";
import { TEMP_BAR } from "../lib/theme";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";

/**
 * Seven days, one row each: name, icon, pop, and a bar showing the day's range on the week's
 * scale with the #5AA9F7→#F7B955→#F2784B temperature ramp (the mobile ui/.../TemperatureRange.kt).
 * Rows expand to the finer numbers — gusts, thunder, humidity and cloud ranges, snow and ice —
 * the same set the mobile 7-day expander shows, fed by the new /api/forecast daily fields.
 */
export function DailyCard({ daily, f, timeZone }: { daily: DayPeriod[]; f: Formatter; timeZone: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  if (daily.length === 0) return null;
  const days = daily.slice(0, 7);
  const weekLow = Math.min(...days.map((d) => d.lowC ?? Infinity));
  const weekHigh = Math.max(...days.map((d) => d.highC ?? -Infinity));
  const span = Math.max(weekHigh - weekLow, 1);
  // The NWS daily list starts today, so the first entry names the "Today" row.
  const today = days[0]?.date ?? "";

  return (
    <WeatherCard title="7 days" className="daily-card">
      <svg width={0} height={0} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="temp-bar" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
            <stop offset="0%" stopColor={TEMP_BAR[0]} />
            <stop offset="50%" stopColor={TEMP_BAR[1]} />
            <stop offset="100%" stopColor={TEMP_BAR[2]} />
          </linearGradient>
        </defs>
      </svg>
      {days.map((d) => {
        const left = ((d.lowC ?? weekLow) - weekLow) / span * 100;
        const width = Math.max(((d.highC ?? weekHigh) - (d.lowC ?? weekLow)) / span * 100, 3);
        const isOpen = open === d.date;
        return (
          <div key={d.date} className="daily-row">
            <button
              type="button"
              className="daily-head"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : d.date)}
            >
              <span className="daily-name">{dayName(d.date, today)}</span>
              <WeatherIcon condition={d.day?.icon} size={26} label={`${d.day?.text ?? d.day?.condition ?? ""} daytime`} />
              <span className="daily-pop">{d.pop != null && d.pop >= 20 ? `${d.pop}%` : ""}</span>
              <span className="daily-low">{f.temperature(d.lowC)}</span>
              <span className="daily-bar-wrap">
                <svg className="daily-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <rect x={left} y={1} width={width} height={4} rx={2} fill="url(#temp-bar)" />
                </svg>
                {/* At ≥1440px the numbers move inside the bar ends (desktop nicety; hidden below). */}
                {width >= 17 && (
                  <>
                    <i className="daily-bar-lo" style={{ left: `calc(${Math.min(left, 86)}% + 4px)` }}>{f.temperature(d.lowC)}</i>
                    <i className="daily-bar-hi" style={{ right: `calc(${Math.max(100 - left - width, 0)}% + 4px)` }}>{f.temperature(d.highC)}</i>
                  </>
                )}
              </span>
              <span className="daily-high">{f.temperature(d.highC)}</span>
            </button>
            {isOpen && (
              <div className="daily-details">
                <div className="daily-halves">
                  <Half label="Day" icon={d.day?.icon} text={d.day?.text}
                    wind={d.day?.windSpeedKph != null ? f.wind(d.day.windSpeedKph, d.day.windDirection) : null}
                    precip={d.day?.precipMm} f={f} />
                  <Half label="Night" icon={d.night?.icon} text={d.night?.text}
                    wind={d.night?.windSpeedKph != null ? f.wind(d.night.windSpeedKph, d.night.windDirection) : null}
                    precip={d.night?.precipMm} f={f} />
                </div>
                <div className="daily-grid">
                  <Detail label="Precipitation" value={
                    [d.pop != null ? `${d.pop}%` : null,
                     d.precipMm != null && d.precipMm > 0 ? f.precipitation(d.precipMm) : null].filter(Boolean).join(" · ") || "—"
                  } />
                  {(d.snowCm ?? 0) > 0 && <Detail label="Snow" value={f.snow(d.snowCm!)} />}
                  {(d.iceMm ?? 0) > 0 && <Detail label="Ice" value={f.precipitation(d.iceMm!)} />}
                  {d.maxGustKph != null && <Detail label="Max gusts" value={f.windSpeed(d.maxGustKph)} />}
                  {d.thunderProb != null && <Detail label="Thunder" value={`${d.thunderProb}%`} />}
                  {d.humidityRange && <Detail label="Humidity" value={`${Math.round(d.humidityRange[0] * 100)}–${Math.round(d.humidityRange[1] * 100)}%`} />}
                  {d.cloudRange && <Detail label="Clouds" value={`${Math.round(d.cloudRange[0] * 100)}–${Math.round(d.cloudRange[1] * 100)}%`} />}
                  {d.sunrise && d.sunset && <Detail label="Sun" value={`↑ ${clock(d.sunrise)} ↓ ${clock(d.sunset)}`} />}
                </div>
                {timeZone && <p className="fineprint muted">Times in {timeZone}.</p>}
              </div>
            )}
          </div>
        );
      })}
    </WeatherCard>
  );
}

function Half({ label, icon, text, wind, precip, f }: {
  // Half is missing when NWS didn't issue that part (tonight after sunset: day is null).
  label: string; icon: IconSpec | null | undefined; text: string | null | undefined; wind: string | null; precip: number | null | undefined; f: Formatter;
}) {
  if (!icon && !text) return null;
  return (
    <div className="daily-half">
      <WeatherIcon condition={icon} size={30} label={`${label}: ${text ?? ""}`} />
      <div>
        <strong>{label}</strong>
        <span>{[text, wind, precip != null && precip > 0 ? f.precipitation(precip) : null].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <span className="daily-detail">
      <span className="muted">{label}</span>
      <b>{value}</b>
    </span>
  );
}
