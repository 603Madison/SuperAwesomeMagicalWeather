import type { AirResponse, Current, Meta } from "../lib/types";
import { ago } from "../lib/time";

/**
 * Data provenance at the bottom of the Today screen (SourcesFooter in ui/home/HomeScreen.kt):
 * who reported what, when we fetched it, and the radar attribution the tiles require.
 */
export function SourcesFooter({ current, air, fetchedAt, meta }: {
  current: Current | null;
  air: AirResponse | null;
  fetchedAt: number | null;
  meta: Meta | null;
}) {
  const lines = [];
  if (current) lines.push(`Current: ${current.source === "observation" ? "NWS observation" : "NWS forecast estimate"}`);
  lines.push("Forecast: National Weather Service");
  lines.push("Alerts: National Weather Service");
  lines.push(`Air quality: ${air?.source === "airnow" ? "AirNow" : "Open-Meteo CAMS"}`);
  lines.push("Radar: NOAA/NWS via IEM");
  if (fetchedAt) lines.push(`Updated ${ago(fetchedAt)}`);
  if (meta) lines.push(`Northvane v${meta.version}${meta.keys.owm || meta.keys.airnow ? " · optional keys on the server" : ""}`);
  return (
    <footer className="sources">
      {lines.map((line) => <p key={line}>{line}</p>)}
    </footer>
  );
}
