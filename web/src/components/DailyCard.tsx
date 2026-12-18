import { useState } from "react";
import type { DayPeriod } from "../lib/types";
import type { Formatter } from "../lib/units";
import { clock, dayName } from "../lib/time";
import { TEMP_BAR } from "../lib/theme";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";

/**
 * Seven days, one row each: name, icon, pop, and a bar showing the day's range on the week's
 * scale with the #5AA9F7→#F7B955→#F2784B temperature ramp (ui/TemperatureRange.kt).
 * Tapping a row expands the day/night details, like DailySection's rows.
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
    <WeatherCard title="7 days">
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
              <svg className="daily-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                <rect x={left} y={1} width={width} height={4} rx={2} fill="url(#temp-bar)" />
              </svg>
              <span className="daily-high">{f.temperature(d.highC)}</span>
            </button>
            {isOpen && (
              <div className="daily-details">
                <Half label="Day" icon={d.day?.icon} text={d.day?.text}
                  wind={d.day?.windSpeedKph != null ? f.wind(d.day.windSpeedKph, d.day.windDirection) : null} />
                <Half label="Night" icon={d.night?.icon} text={d.night?.text}
                  wind={d.night?.windSpeedKph != null ? f.wind(d.night.windSpeedKph, d.night.windDirection) : null} />
                {(d.pop != null || d.precipMm != null || d.snowCm != null) && (
                  <p>
                    Precipitation: {[
                      d.pop != null ? `${d.pop}%` : null,
                      d.precipMm != null && d.precipMm > 0 ? f.precipitation(d.precipMm) : null,
                      d.snowCm != null && d.snowCm > 0 ? f.snow(d.snowCm) : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                )}
                {d.sunrise && d.sunset && (
                  <p className="muted">Sunrise {clock(d.sunrise)} · Sunset {clock(d.sunset)}{timeZone ? ` (${timeZone})` : ""}</p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </WeatherCard>
  );
}

function Half({ label, icon, text, wind }: { label: string; icon: DayPeriod["day"]["icon"]; text: string | null; wind: string | null }) {
  if (!icon && !text) return null;
  return (
    <div className="daily-half">
      <WeatherIcon condition={icon} size={30} label={`${label}: ${text ?? ""}`} />
      <div>
        <strong>{label}</strong>
        <span>{[text, wind].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
  );
}
