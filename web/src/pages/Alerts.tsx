import { useState } from "react";
import { CheckCircle, ChevronDown, ChevronUp, Info } from "lucide-react";
import { useSettings, useWeather } from "../lib/state";
import { alertCategory } from "../lib/api";
import { alertColor } from "../lib/theme";
import { instant } from "../lib/time";
import type { WeatherAlertItem } from "../lib/types";

/**
 * The Alerts tab: one card per active alert with the category color bar, chips, time window and
 * an expandable body (AlertCard in ui/alerts/AlertsScreen.kt).
 */
export function Alerts() {
  const alerts = useWeather((s) => s.alerts);
  const loading = useWeather((s) => s.loading);
  const error = useWeather((s) => s.error);
  const placeInfo = useWeather((s) => s.place);
  const places = useSettings((s) => s.places);
  const zone = placeInfo?.timeZone ?? null;
  if (places.length === 0) return <p className="muted pad">Pick a place first on the Today tab.</p>;
  if (loading && alerts.length === 0) return <p className="muted pad">Loading alerts…</p>;
  if (error && alerts.length === 0) return <p className="error-text pad" role="alert">{error}</p>;
  if (alerts.length === 0) {
    return (
      <div className="card info-card">
        <CheckCircle size={22} color="#2E9D5B" aria-hidden="true" />
        <div>
          <h2>No active alerts</h2>
          <p className="muted">
            The National Weather Service has no watches, warnings or advisories
            {placeInfo?.city ? ` for ${placeInfo.city}` : ""}.
          </p>
        </div>
      </div>
    );
  }
  const ordered = [...alerts].sort(
    (a, b) => ["warning", "watch", "advisory", "statement", "other"].indexOf(alertCategory(a)) -
      ["warning", "watch", "advisory", "statement", "other"].indexOf(alertCategory(b)),
  );
  return (
    <div className="stack">
      <p className="muted">
        <Info size={14} aria-hidden="true" /> {alerts.length} active alert{alerts.length === 1 ? "" : "s"} from the
        National Weather Service. Tap a card for the full text.
      </p>
      {ordered.map((alert) => <AlertCard key={alert.id} alert={alert} timeZone={zone} />)}
    </div>
  );
}

function AlertCard({ alert, timeZone }: { alert: WeatherAlertItem; timeZone: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const color = alertColor(alert);
  const from = alert.effective ?? alert.onset;
  const until = alert.ends ?? alert.expires;
  return (
    <button
      type="button"
      className="card alert-card"
      aria-expanded={expanded}
      onClick={() => setExpanded((v) => !v)}
      style={{ borderLeft: `6px solid ${color}` }}
    >
      <h2 className="alert-event" style={{ color }}>{alert.event}</h2>
      <span className="chip-row">
        <span className="mini-chip" style={{ backgroundColor: `${color}1f`, color }}>
          {alert.severity ? capitalize(alert.severity) : ALERT_LABEL[alertCategory(alert)]}
        </span>
        {alert.urgency && alert.urgency !== "Unknown" && <span className="mini-chip quiet">{capitalize(alert.urgency)}</span>}
        {alert.certainty && alert.certainty !== "Unknown" && <span className="mini-chip quiet">{capitalize(alert.certainty)}</span>}
      </span>
      {(from || until) && (
        <p>{[from ? `From ${instant(from, timeZone)}` : null, until ? `until ${instant(until, timeZone)}` : null].filter(Boolean).join(" ").replace(/^./, (c) => c.toUpperCase())}</p>
      )}
      {alert.areaDesc && (
        <p className={`muted area ${expanded ? "" : "clamp2"}`}>{alert.areaDesc}</p>
      )}
      <span className="more-link">
        {expanded ? <>Less <ChevronUp size={14} aria-hidden="true" /></> : <>Tap for details <ChevronDown size={14} aria-hidden="true" /></>}
      </span>
      {expanded && (
        <div className="alert-body">
          {alert.headline && <p className="headline">{alert.headline}</p>}
          {alert.description && <p>{alert.description.trim()}</p>}
          {alert.instruction && (
            <>
              <h3>What to do</h3>
              <p>{alert.instruction.trim()}</p>
            </>
          )}
          {alert.senderName && <p className="fineprint muted">Issued by {alert.senderName}</p>}
        </div>
      )}
    </button>
  );
}

const ALERT_LABEL: Record<string, string> = {
  warning: "Warning", watch: "Watch", advisory: "Advisory", statement: "Statement", other: "Other",
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
