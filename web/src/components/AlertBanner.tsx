import { Link } from "react-router-dom";
import { ChevronRight, TriangleAlert } from "lucide-react";
import type { WeatherAlertItem } from "../lib/types";
import type { Formatter } from "../lib/units";
import { alertCategory } from "../lib/api";
import { alertColor } from "../lib/theme";
import { instant } from "../lib/time";
import { alertSpot, describeSpot, type GeoPt } from "../lib/geo";

const ORDER = ["warning", "watch", "advisory", "statement", "other"];

/** The most urgent of the active alerts, like AlertClassifier.mostUrgent on mobile. */
export function topAlert(alerts: WeatherAlertItem[]): WeatherAlertItem | null {
  return [...alerts].sort((a, b) => ORDER.indexOf(alertCategory(a)) - ORDER.indexOf(alertCategory(b)))[0] ?? null;
}

/**
 * The compact banner atop the Today screen: solid color for warnings, tinted for the rest
 * (AlertBanner in the mobile ui/home/HomeScreen.kt), including the storm-based spot line —
 * "You're in the warning area" / "12 km west of you" — from AlertAreas.describe.
 */
export function AlertBanner({ alerts, timeZone, place, f }: {
  alerts: WeatherAlertItem[];
  timeZone: string | null | undefined;
  place: GeoPt | null;
  f: Formatter;
}) {
  const top = topAlert(alerts);
  if (!top) return null;
  const category = alertCategory(top);
  const color = alertColor(top);
  const solid = category === "warning";
  const until = (top.ends ?? top.expires) ? `Until ${instant(top.ends ?? top.expires!, timeZone)}` : null;
  const more = alerts.length > 1 ? `+${alerts.length - 1} more` : null;
  const spot = place ? describeSpot(alertSpot(top, place), top, f) : null;
  return (
    <Link
      to="/alerts"
      className={`alert-banner ${solid ? "solid" : "tinted"}`}
      style={{
        backgroundColor: solid ? color : `${color}24`,
        // Severity stripe along the left edge, the family's quiet danger idiom.
        borderLeft: `5px solid ${solid ? "rgb(0 0 0 / 0.28)" : color}`,
      }}
      aria-label={`${top.event}. ${spot ?? until ?? "Open for details"}`}
    >
      <TriangleAlert size={22} color={solid ? "#ffffff" : color} aria-hidden="true" />
      <span className="alert-banner-text">
        <strong>{top.event}</strong>
        {spot && <span className={`alert-spot ${solid ? "on-solid" : ""}`}>{spot}</span>}
        <span className={solid ? "alert-sub on-solid" : "alert-sub"}>
          {[until, more].filter(Boolean).join(" · ") || "Open for details"}
        </span>
      </span>
      <ChevronRight size={18} className="alert-chevron" aria-hidden="true" />
    </Link>
  );
}
