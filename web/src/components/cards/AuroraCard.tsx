import type { AuroraBand, DayPeriod, HourPeriod } from "../../lib/types";
import {
  auroraOutlook, auroraView, geomagneticLatitude, stormScale, viewLabel, viewRank,
  type AuroraNightReport, type AuroraView,
} from "../../lib/aurora";
import { clock, instant, wallOfInstant } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

// HazardSections.kt AuroraSection colors (viewColor) — violet overhead, green at the horizon.
const viewColor = (view: AuroraView): string =>
  view === "OVERHEAD" ? "#8E6BE8" : view === "HORIZON" ? "#2FBF71" : view === "CAMERA" ? "#4FA3A5" : "var(--on-surface-variant)";

/**
 * The aurora card, gated exactly like the mobile decision (lib/aurora.ts): it renders only when
 * tonight's or tomorrow-night's peak Kp puts the oval within reach from here (view != NONE).
 * Otherwise it returns null — no empty card, no "No aurora expected" filler. When visible: the
 * headline night, its view wording, the per-night row when both nights qualify, the cloud caveat
 * on overcast nights, and the Kp strip chart from /api/aurora.
 */
export function AuroraCard({ bands, zone, latitude, longitude, hourly, daily }: {
  bands: AuroraBand[];
  zone: string | null;
  latitude: number | null;
  longitude: number | null;
  hourly: HourPeriod[];
  daily: DayPeriod[];
}) {
  if (latitude == null || longitude == null) return null;
  const outlook = auroraOutlook(bands, daily, hourly, latitude, longitude, zone);
  if (outlook.nights.length === 0) return null;

  // The display night, mobile's pick: best view, then highest Kp.
  const best = outlook.nights.reduce((a, b) =>
    viewRank[b.view] * 10 + b.maxKp > viewRank[a.view] * 10 + a.maxKp ? b : a,
  );
  const today = daily[0]?.date ?? "";
  const steps = bands.slice(-24);
  const magLat = outlook.magLat;

  return (
    <WeatherCard title="Aurora" action={<StaleNote slice="aurora" />}>
      <p className="aurora-headline" style={{ color: viewColor(best.view) }}>
        Northern lights possible {nightName(best.date, today)}
      </p>
      <p className="muted">{nightLine(best, outlook.southern, zone)}</p>
      {best.view === "CAMERA" && (
        // Mobile wording: the AuroraView.CAMERA label plus the tip note's camera half.
        <p className="muted">Phone camera only — a phone's night mode shows more than your eyes can.</p>
      )}
      {best.cloudPercent != null && (
        <p className="muted" style={best.cloudPercent >= 75 ? { color: "#EF7D1A" } : undefined}>
          {/* AuroraSection cloud tiers; the ≥85% case (AuroraAlerts.OVERCAST) reads "likely hidden". */}
          {best.cloudPercent >= 75
            ? `Clouds about ${best.cloudPercent}%: likely hidden`
            : best.cloudPercent >= 40
              ? `Clouds about ${best.cloudPercent}%: look for breaks`
              : `Mostly clear (clouds about ${best.cloudPercent}%)`}
        </p>
      )}
      {outlook.nights.length > 1 && (
        <ul className="aurora-nights">
          {outlook.nights.map((n) => (
            <li key={n.date}>
              <b style={{ color: viewColor(n.view) }}>{nightName(n.date, today)}</b>
              <span className="muted">Kp {n.maxKp.toFixed(1)} · {viewLabel(n.view, outlook.southern).toLowerCase()}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="kp-strip" role="img" aria-label={`Geomagnetic Kp index, peaking at ${best.maxKp.toFixed(1)}`}>
        {steps.map((b) => (
          <div key={b.timeTag} className="kp-bar-wrap" title={`${instant(b.timeTag, zone)} · Kp ${b.kp.toFixed(1)} (${b.kind})`}>
            <div
              className="kp-bar"
              style={{ height: `${(b.kp / 9) * 100}%`, backgroundColor: viewColor(auroraView(b.kp, magLat)) }}
            />
          </div>
        ))}
      </div>
      <p className="fineprint muted">
        Get away from lights and look {outlook.southern ? "south" : "north"} after dark; let your eyes
        adjust for 15 minutes. NOAA Space Weather Prediction Center.
      </p>
    </WeatherCard>
  );
}

/** Mobile's night naming: today's night is "tonight", later ones get the weekday. */
function nightName(date: string, today: string): string {
  return date === today ? "tonight" : `${weekdayName(date)} night`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function weekdayName(date: string): string {
  return WEEKDAYS[new Date(`${date}T12:00`).getDay()];
}

/** The best-night summary line: view · best around … · storm scale (mobile's Note join). */
function nightLine(n: AuroraNightReport, southern: boolean, zone: string | null): string {
  const parts = [
    viewLabel(n.view, southern),
    // smart() takes an absolute instant; the peak block boundary is one (epoch ms → ISO).
    // The time of the peak block in the place's zone (mobile's time.hour(peakAt)).
    n.peakAtMs != null ? `best around ${clock(wallOfInstant(new Date(n.peakAtMs), zone))}` : null,
    stormScale(n.maxKp) ?? `Kp ${n.maxKp.toFixed(1)}`,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** Kept for the Outlook tile's bar tinting (the strip used to key off kp bands). */
export const kpColor = (kp: number) => (kp >= 7 ? "#8E3FA0" : kp >= 5 ? "#D32F2F" : kp >= 4 ? "#EF7D1A" : "#3FA34D");
export { geomagneticLatitude };
