import { useState } from "react";
import type { Current, DayPeriod, IconSpec } from "../lib/types";
import type { Formatter } from "../lib/units";
import { feelsLikeC } from "../lib/units";
import { ago, instant } from "../lib/time";
import { skyGradient, warningGradient } from "../lib/theme";
import { WeatherIcon } from "./WeatherIcon";

interface HeroCardProps {
  current: Current;
  today: DayPeriod | null;
  warning: boolean;
  dark: boolean;
  headline: string | null;
  wear: string | null;
  f: Formatter;
}

/**
 * The big top card on Today: 88px light temperature, description, feels like H/L, wind+gusts,
 * the nowcast headline and the wear line — mirroring HeroCard in ui/home/HomeScreen.kt.
 */
export function HeroCard({ current, today, warning, dark, headline, wear, f }: HeroCardProps) {
  const [showDetails, setShowDetails] = useState(false);
  const condition = current.condition ?? "unknown";
  const isDay = !current.isNight;
  const icon: IconSpec = current.icon ?? { isDay, codes: [] };
  const [top, bottom] = warning ? warningGradient(dark) : skyGradient(condition, isDay, dark);
  // HomeScreen.kt only shows gusts when they clear the wind speed by 8 km/h.
  const gust = current.windGustKph != null && current.windSpeedKph != null && current.windGustKph - current.windSpeedKph >= 8
    ? `, gusts ${f.windSpeed(current.windGustKph)}` : "";
  const feels = current.feelsLikeC ?? (current.temperatureC != null
    ? feelsLikeC(current.temperatureC, current.humidity, current.windSpeedKph) : null);
  const details: [string, string][] = [];
  if (current.humidity != null) details.push(["Humidity", f.percent(current.humidity)]);
  if (current.dewpointC != null) details.push(["Dew point", f.temperature(current.dewpointC)]);
  if (current.pressureHpa != null) details.push(["Pressure", f.pressure(current.pressureHpa)]);
  if (current.visibilityKm != null) details.push(["Visibility", f.visibility(current.visibilityKm)]);
  if (current.precipitationMm != null && current.precipitationMm > 0) details.push(["Precipitation", f.precipitation(current.precipitationMm)]);
  const source = current.source === "observation"
    ? (current.stationName ? shortenStation(current.stationName) : "NWS observation")
    : "Estimated from NWS forecast";

  return (
    <div className="hero" style={{ backgroundImage: `linear-gradient(180deg, ${top}, ${bottom})` }}>
      <div className="hero-top">
        <div className="hero-left">
          <div className="hero-temp">{f.temperature(current.temperatureC)}</div>
          <div className="hero-desc">{current.text ?? conditionLabel(condition)}</div>
          {(feels != null || today?.highC != null || today?.lowC != null) && (
            <div className="hero-line">
              {[
                feels != null ? `Feels like\u00A0${f.temperature(feels)}` : null,
                today && (today.highC != null || today.lowC != null) ? `H\u00A0${f.temperature(today.highC)}  L\u00A0${f.temperature(today.lowC)}` : null,
              ].filter(Boolean).join("  ·  ")}
            </div>
          )}
          {current.windSpeedKph != null && (
            <div className="hero-line">
              Wind {f.wind(current.windSpeedKph, current.windDirection)}{gust}
            </div>
          )}
        </div>
        <WeatherIcon condition={icon} size={104} onDark label={current.text ?? condition} />
      </div>
      {headline && <p className="hero-headline">{headline}</p>}
      {wear && <p className="hero-wear">Wear: {wear}</p>}
      {showDetails && details.length > 0 && (
        <dl className="hero-details">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="hero-foot">
        <span className="source-badge" title={current.observedAt ? instant(current.observedAt, current.timeZone) : undefined}>
          <span className="source-dot" aria-hidden="true" />
          {source}
          {current.observedAt ? ` · ${ago(new Date(current.observedAt).getTime())}` : ""}
        </span>
        {details.length > 0 && (
          <button type="button" className="text-button" onClick={() => setShowDetails((v) => !v)}>
            {showDetails ? "Less" : "Details"}
          </button>
        )}
      </div>
    </div>
  );
}

/** HomeScreen.kt stationLabel: NWS repeats the town; keep the informative part. */
function shortenStation(name: string): string {
  const town = name.split(", ")[0];
  const rest = name.split(", ").slice(1).join(", ");
  return rest && rest.toLowerCase().includes(town.toLowerCase()) ? rest : name;
}

function conditionLabel(condition: string): string {
  return condition.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
