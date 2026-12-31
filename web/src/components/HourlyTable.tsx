import type { HourPeriod } from "../lib/types";
import type { Formatter } from "../lib/units";
import { hourLabel, todayDateInZone } from "../lib/time";
import { WeatherCard } from "./WeatherCard";
import { WeatherIcon } from "./WeatherIcon";

/**
 * The 36-hour outlook, in the phone's shape (ui/home/ForecastSections.kt HourlyColumn → an
 * hourly rail, not a page-tower): a sideways-scrolling row of hour columns — time, icon, temp,
 * the numbers that matter (feels, precip, wind/gusts) — grouped by day, with the temp sparkline
 * on top. Owner 2026-12-27: the old full-width 11-column table "takes up half the page lol.
 * That needs a redesign". The wide desktop table survives underneath, collapsed by default,
 * for the rare deep-dive (humidity, dew point, cloud cover, thunder per hour).
 */
export function HourlyTable({ hourly, f, timeZone }: { hourly: HourPeriod[]; f: Formatter; timeZone: string | null }) {
  if (hourly.length === 0) return null;
  const today = todayDateInZone(timeZone);
  // Day groups, in order: place-wall date → that day's hours.
  const groups: { date: string; hours: { h: HourPeriod; i: number }[] }[] = [];
  hourly.forEach((h, i) => {
    const date = h.start.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.hours.push({ h, i });
    else groups.push({ date, hours: [{ h, i }] });
  });
  return (
    <WeatherCard title="Next 36 hours" className="hourly-card">
      <TempStrip hourly={hourly} f={f} />
      <div className="hourly-rail" role="list" aria-label="Hourly forecast, scroll sideways">
        {groups.map((g, gi) => (
          <div className="hour-group" key={g.date} role="listitem">
            <div className="hour-daytag muted fineprint">{gi === 0 && g.date === today ? "Today" : weekdayOf(g.date)}</div>
            {g.hours.map(({ h, i }) => (
              <div className={`hour-cell${i === 0 ? " now" : ""}`} key={h.start} title={hourTitle(h, f, i === 0 ? "Now" : hourLabel(h.start))}>
                <span className="hour-time">{i === 0 ? "Now" : hourLabel(h.start)}</span>
                <WeatherIcon condition={h.icon} size={26} label={`${h.text ?? h.condition ?? ""} ${hourLabel(h.start)}`} />
                <span className="hour-temp strong">{f.temperature(h.temperatureC)}</span>
                <span className="hour-feels muted">{h.feelsLikeC != null ? f.temperature(h.feelsLikeC) : "·"}</span>
                <span className={"hour-precip" + (h.precipProb != null && h.precipProb >= 50 ? " wet" : "")}>
                  {h.precipProb != null && h.precipProb > 0 ? `${h.precipProb}%` : "·"}
                  {h.precipMm != null && h.precipMm >= 0.2 ? <em> {f.precipitation(h.precipMm).replace(" in", "″")}</em> : null}
                </span>
                <span className="hour-wind" title={h.windDirection != null ? `From ${Math.round(h.windDirection)}°` : undefined}>
                  <WindArrow dir={h.windDirection} />
                  {h.windSpeedKph != null ? `${f.windNumber(h.windSpeedKph)} ${f.windUnit()}` : "·"}
                </span>
                {gustShown(h) && <span className="hour-gust muted">gust {f.windNumber(h.windGustKph!)}</span>}
                {h.thunderProb != null && h.thunderProb >= 10 && <span className="hour-thunder" title={`${h.thunderProb}% thunder`}>⚡</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <details className="hourly-details">
        <summary className="fineprint muted">Full table — humidity, dew point, clouds, thunder by hour</summary>
        <div className="hourly-scroll">
          <FullTable hourly={hourly} f={f} today={today} />
        </div>
      </details>
    </WeatherCard>
  );
}

/**
 * When a cell earns the gust line — the phone's rule (ForecastSections.kt HourRow.GUST bolds
 * gusts at ≥ speed + 8 km/h) widened with an absolute floor (≥ 32 kph ≈ 20 mph, where gusts are
 * the story whatever the wind says). The value inherits the wind line's unit; "gust" reads as
 * an English word, not a code — owner 2026-12-28 on "g22": "nobody is going to know" shorthand.
 */
function gustShown(h: HourPeriod): h is HourPeriod & { windGustKph: number } {
  const gust = h.windGustKph;
  if (gust == null) return false;
  return gust - (h.windSpeedKph ?? 0) >= 8 || gust >= 32;
}

/** "Tue" for a place-wall date (the rail's day tags; the phone's day headers, same voice). */
function weekdayOf(dateWall: string): string {
  const d = new Date(dateWall + "T12:00");
  return Number.isNaN(d.getTime()) ? dateWall : d.toLocaleDateString(undefined, { weekday: "short" });
}

/** The cell's hover text: the desktop table's extra columns, without the table's height. */
function hourTitle(h: HourPeriod, f: Formatter, when: string): string {
  const bits = [when, h.text ?? h.condition ?? "", `${f.temperature(h.temperatureC)} (feels ${f.temperature(h.feelsLikeC)})`];
  if (h.precipProb != null) bits.push(`${h.precipProb}% precip`);
  if (h.thunderProb != null) bits.push(`${h.thunderProb}% thunder`);
  if (h.humidity != null) bits.push(`${Math.round(h.humidity * 100)}% humidity`);
  if (h.dewpointC != null) bits.push(`dew ${f.temperature(h.dewpointC)}`);
  if (h.skyCover != null) bits.push(`${Math.round(h.skyCover * 100)}% clouds`);
  return bits.filter(Boolean).join(" · ");
}

/** The old desktop table, now the collapsed deep-dive under the rail. */
function FullTable({ hourly, f, today }: { hourly: HourPeriod[]; f: Formatter; today: string }) {
  return (
    <table className="hourly">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col"><span className="sr-only">Conditions</span></th>
          <th scope="col">Temp</th>
          <th scope="col">Feels</th>
          <th scope="col">Precip</th>
          <th scope="col">Thunder</th>
          <th scope="col">Wind</th>
          <th scope="col">Gusts</th>
          <th scope="col">Hum.</th>
          <th scope="col">Dew pt</th>
          <th scope="col">Clouds</th>
        </tr>
      </thead>
      <tbody>
        {hourly.map((h, i) => (
          <tr key={h.start} className={h.start.slice(0, 10) !== hourly[i - 1]?.start.slice(0, 10) && i > 0 ? "new-day" : undefined}>
            <th scope="row">
              {i === 0 ? "Now" : hourLabel(h.start)}
              {h.start.slice(0, 10) === today && i === 0 && <span className="muted"> · today</span>}
            </th>
            <td>
              <WeatherIcon condition={h.icon} size={24} label={`${h.text ?? h.condition ?? ""} ${hourLabel(h.start)}`} />
            </td>
            <td className="strong">{f.temperature(h.temperatureC)}</td>
            <td>{f.temperature(h.feelsLikeC)}</td>
            <td className={h.precipProb != null && h.precipProb >= 50 ? "wet" : undefined}>
              {h.precipProb != null ? `${h.precipProb}%` : "·"}
              {h.precipMm != null && h.precipMm >= 0.2 && <span className="muted"> {f.precipitation(h.precipMm)}</span>}
            </td>
            <td>{h.thunderProb != null && h.thunderProb >= 10 ? `${h.thunderProb}%` : "·"}</td>
            <td>
              {h.windSpeedKph != null ? (
                <span className="wind-cell" title={h.windDirection != null ? `From ${Math.round(h.windDirection)}°` : undefined}>
                  <WindArrow dir={h.windDirection} /> {f.windNumber(h.windSpeedKph)}
                </span>
              ) : "·"}
            </td>
            <td>{h.windGustKph != null ? f.windNumber(h.windGustKph) : "·"}</td>
            <td>{h.humidity != null ? Math.round(h.humidity * 100) + "%" : "·"}</td>
            <td>{f.temperature(h.dewpointC)}</td>
            <td>{h.skyCover != null ? Math.round(h.skyCover * 100) + "%" : "·"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The temperature column, seen whole: a 36-hour sparkline strip above the rail with the now
 * point picked out (same rows the rail lists). Wide viewBox, non-uniform scale — a marker per
 * point would stretch, so the now dot rides in its own uniform overlay box.
 */
function TempStrip({ hourly, f }: { hourly: HourPeriod[]; f: Formatter }) {
  const temps = hourly.map((h) => h.temperatureC);
  const vals = temps.filter((t): t is number => t != null);
  if (vals.length < 3) return null;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, 1);
  const W = 600;
  const H = 56;
  const x = (i: number) => (i / (hourly.length - 1)) * (W - 8) + 4;
  const y = (t: number | null) => (t == null ? H - 6 : H - 8 - ((t - lo) / span) * (H - 20));
  const line = hourly.map((h, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(h.temperatureC).toFixed(1)}`).join(" ");
  const wet = hourly.map((h, i) => (h.precipProb != null && h.precipProb >= 50 ? x(i) : null)).filter((v): v is number => v != null);
  const nowX = x(0);
  const nowY = y(hourly[0].temperatureC);
  return (
    <div className="hourly-strip">
      <svg viewBox={`0 0 ${W} ${H}`} className="hourly-spark" role="img"
        aria-label={`Temperature for the next ${hourly.length} hours, from ${f.temperature(lo)} to ${f.temperature(hi)}`}>
        <defs>
          <linearGradient id="hourly-temp-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.26" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {wet.map((wx, i) => (
          <rect key={i} x={wx - (W - 8) / (hourly.length - 1) / 2} y={0} width={(W - 8) / (hourly.length - 1)} height={H} fill="var(--primary)" opacity="0.06" />
        ))}
        <path d={`${line} L${x(hourly.length - 1).toFixed(1)} ${H} L${x(0).toFixed(1)} ${H} Z`} fill="url(#hourly-temp-fill)" stroke="none" />
        <path d={line} fill="none" stroke="var(--primary)" strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx={nowX} cy={nowY} r="3" fill="var(--primary)" stroke="var(--container)" strokeWidth="1.5" />
      </svg>
      <span className="hourly-strip-lo muted fineprint">{f.temperature(lo)}</span>
      <span className="hourly-strip-hi muted fineprint">{f.temperature(hi)}</span>
    </div>
  );
}

/** The direction the wind blows toward (NWS reports where it comes from). */
function WindArrow({ dir }: { dir: number | null | undefined }) {
  if (dir == null) return null;
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" style={{ transform: `rotate(${dir + 180}deg)` }}>
      <path d="M6 1 L6 11 M6 1 L3 4 M6 1 L9 4" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
}
