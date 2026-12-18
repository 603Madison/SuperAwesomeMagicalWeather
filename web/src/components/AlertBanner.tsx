import { Link } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import type { WeatherAlertItem } from "../lib/types";
import { alertCategory } from "../lib/api";
import { alertColor } from "../lib/theme";
import { instant } from "../lib/time";

const ORDER = ["warning", "watch", "advisory", "statement", "other"];

/** The most urgent of the active alerts, like AlertClassifier.mostUrgent on mobile. */
export function topAlert(alerts: WeatherAlertItem[]): WeatherAlertItem | null {
  return [...alerts].sort((a, b) => ORDER.indexOf(alertCategory(a)) - ORDER.indexOf(alertCategory(b)))[0] ?? null;
}

/**
 * The compact banner atop the Today screen: solid color for warnings, tinted for the rest
 * (AlertBanner in ui/home/HomeScreen.kt), tappable to the Alerts tab.
 */
export function AlertBanner({ alerts, timeZone }: { alerts: WeatherAlertItem[]; timeZone: string | null | undefined }) {
  const top = topAlert(alerts);
  if (!top) return null;
  const category = alertCategory(top);
  const color = alertColor(top);
  const solid = category === "warning";
  const until = (top.ends ?? top.expires) ? `Until ${instant(top.ends ?? top.expires!, timeZone)}` : null;
  const more = alerts.length > 1 ? `+${alerts.length - 1} more` : null;
  return (
    <Link
      to="/alerts"
      className={`alert-banner ${solid ? "solid" : "tinted"}`}
      style={solid ? { backgroundColor: color } : { backgroundColor: `${color}24` }}
      aria-label={`${top.event}. ${until ?? "Tap for details"}`}
    >
      <TriangleAlert size={22} color={solid ? "#ffffff" : color} aria-hidden="true" />
      <span className="alert-banner-text">
        <strong>{top.event}</strong>
        <span className={solid ? "alert-sub on-solid" : "alert-sub"}>
          {[until, more].filter(Boolean).join(" · ") || "Tap for details"}
        </span>
      </span>
    </Link>
  );
}
