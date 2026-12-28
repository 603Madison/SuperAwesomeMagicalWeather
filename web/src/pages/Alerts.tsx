import { useEffect, useMemo, useState } from "react";
import { CheckCircle } from "lucide-react";
import { activePlace, useSettings, useWeather } from "../lib/state";
import { alertCategory } from "../lib/api";
import { alertColor } from "../lib/theme";
import { instant } from "../lib/time";
import { alertStatus } from "../lib/alertstatus";
import { AlertStatusNote } from "../components/AlertStatusNote";
import { Formatter } from "../lib/units";
import { alertSpot, describeSpot } from "../lib/geo";
import type { WeatherAlertItem } from "../lib/types";
import { Notice } from "../components/ui";

const ORDER = ["warning", "watch", "advisory", "statement", "other"];

/**
 * The Alerts route as a desktop split view: a list column (mobile AlertsScreen.kt card order —
 * by category, most urgent first) and a detail pane that shows the description and instruction
 * fully, without the phone's tap-to-expand. Selecting an alert on the list swaps the pane; below
 * 760px it becomes list-then-detail stacked.
 */
export function Alerts() {
  const units = useSettings((s) => s.units);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const alerts = useWeather((s) => s.alerts);
  const loading = useWeather((s) => s.loading);
  const error = useWeather((s) => s.error);
  const placeInfo = useWeather((s) => s.place);
  const refresh = useWeather((s) => s.refresh);
  const alertsFailed = useWeather((s) => s.failedSlices.includes("alerts"));
  const alertsOkAt = useWeather((s) => s.lastOkAt.alerts);
  const source = useWeather((s) => s.alertsSource);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const f = useMemo(() => new Formatter(units), [units]);
  const zone = placeInfo?.timeZone ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const ordered = useMemo(
    () => [...alerts].sort((a, b) => ORDER.indexOf(alertCategory(a)) - ORDER.indexOf(alertCategory(b))),
    [alerts],
  );
  // Keep the selection valid across refreshes: drop it, then fall back to the top alert.
  useEffect(() => {
    if (selectedId && !ordered.some((a) => a.id === selectedId)) setSelectedId(null);
  }, [ordered, selectedId]);
  const selected = ordered.find((a) => a.id === selectedId) ?? ordered[0] ?? null;
  const status = alertStatus({ failed: alertsFailed, alerts, lastOkAt: alertsOkAt, source });
  const retry = () => { if (home) void refresh(home.lat, home.lon); };
  const statusNote = <AlertStatusNote status={status} timeZone={zone} onRetry={retry} />;

  if (ordered.length === 0) {
    // A failed check is never "no alerts" — say the check failed (the store keeps no list here).
    if (status.kind === "failed") return statusNote;
    if (error && alerts.length === 0) return <Notice tone="error" onRetry={retry}>{error}</Notice>;
    if (loading && ordered.length === 0 && !placeInfo) return <p className="muted pad">Loading alerts…</p>;
    return (
      <>
      {statusNote}
      <div className="card info-card none-card">
        <CheckCircle size={26} color="#2E9D5B" aria-hidden="true" />
        <div>
          <h2>No active alerts</h2>
          <p className="muted">
            The National Weather Service has no watches, warnings or advisories
            {placeInfo?.city ? ` for ${placeInfo.city}` : ""} — the full list updates with the next refresh.
          </p>
        </div>
      </div>
      </>
    );
  }

  return (
    <>
    {statusNote}
    <div className="alerts-layout">
      <ul className="alert-list" aria-label="Active alerts">
        {ordered.map((alert) => {
          const color = alertColor(alert);
          const spot = home ? describeSpot(alertSpot(alert, { lat: home.lat, lon: home.lon }), alert, f) : null;
          const until = alert.ends ?? alert.expires;
          return (
            <li key={alert.id}>
              <button
                type="button"
                id={alert.id}
                className={`alert-list-item ${selected?.id === alert.id ? "selected" : ""}`}
                style={{ borderLeftColor: color }}
                aria-current={selected?.id === alert.id}
                onClick={() => setSelectedId(alert.id)}
              >
                <span className="alert-event" style={{ color }}>{alert.event}</span>
                {spot && <span className="alert-spot-line">{spot}</span>}
                <span className="muted fineprint">
                  {until ? `Until ${instant(until, zone)}` : "Timing not set"}{alert.areaDesc ? ` · ${alert.areaDesc.split(",")[0]}` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {selected && <AlertDetail alert={selected} timeZone={zone} />}
    </div>
    </>
  );
}

/** The detail pane: chips, times, full description and instruction — AlertCard's expanded body,
 * always open because the pane has the room. */
function AlertDetail({ alert, timeZone }: { alert: WeatherAlertItem; timeZone: string | null }) {
  const color = alertColor(alert);
  const from = alert.effective ?? alert.onset;
  const until = alert.ends ?? alert.expires;
  const times: [string, string | null][] = [
    ["Sent", alert.sent], ["Effective", alert.effective], ["Onset", alert.onset], ["Expires", alert.expires], ["Ends", alert.ends],
  ];
  return (
    <article className="alert-detail card" aria-live="polite">
      <header className="alert-detail-head" style={{ borderTopColor: color }}>
        <h2 style={{ color }}>{alert.event}</h2>
        <span className="chip-row">
          <span className="mini-chip" style={{ backgroundColor: `${color}1f`, color }}>
            {alert.severity ? capitalize(alert.severity) : capitalize(alertCategory(alert))}
          </span>
          {alert.urgency && alert.urgency !== "Unknown" && <span className="mini-chip quiet">{capitalize(alert.urgency)}</span>}
          {alert.certainty && alert.certainty !== "Unknown" && <span className="mini-chip quiet">{capitalize(alert.certainty)}</span>}
        </span>
        {(from || until) && (
          <p className="alert-window">
            {[from ? `From ${instant(from, timeZone)}` : null, until ? `until ${instant(until, timeZone)}` : null]
              .filter(Boolean).join(" ").replace(/^./, (c) => c.toUpperCase())}
          </p>
        )}
      </header>
      {alert.headline && <p className="headline">{alert.headline}</p>}
      {alert.description && <p className="alert-text">{alert.description.trim()}</p>}
      {alert.instruction && (
        <>
          <h3>What to do</h3>
          <p className="alert-text">{alert.instruction.trim()}</p>
        </>
      )}
      {alert.areaDesc && (
        <>
          <h3>Areas</h3>
          <p className="alert-text muted">{alert.areaDesc}</p>
        </>
      )}
      <dl className="alert-times">
        {times.filter(([, iso]) => iso).map(([label, iso]) => (
          <div key={label}><dt>{label}</dt><dd>{instant(iso!, timeZone)}</dd></div>
        ))}
      </dl>
      {alert.senderName && <p className="fineprint muted">Issued by {alert.senderName}. See the Radar tab for the alert area on the map.</p>}
    </article>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
