import type { AuroraBand } from "../../lib/types";
import { instant } from "../../lib/time";
import { WeatherCard } from "../WeatherCard";
import { StaleNote } from "../ui";

/**
 * The planetary K-index strip from /api/aurora with a visibility hint: as a rule of thumb the
 * auroral boundary sits near 67° − 2.5·Kp, so places at/above that latitude can see it
 * (same approach the mobile AuroraAdvisor summary reaches at glance weight).
 */
export function AuroraCard({ bands, zone, latitude }: { bands: AuroraBand[]; zone: string | null; latitude: number | null }) {
  const steps = bands.slice(-24);
  if (steps.length === 0) return null;
  const best = steps.reduce((a, b) => (b.kp > a.kp ? b : a));
  const boundary = Math.round(67 - 2.5 * best.kp);
  const fromHere = latitude != null && Math.abs(latitude) >= boundary;
  return (
    <WeatherCard title="Aurora" action={<StaleNote slice="aurora" />}>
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

export const kpColor = (kp: number) => (kp >= 7 ? "#8E3FA0" : kp >= 5 ? "#D32F2F" : kp >= 4 ? "#EF7D1A" : "#3FA34D");
