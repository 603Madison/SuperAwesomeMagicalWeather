import type { AirResponse, Current, Meta } from "../lib/types";
import { ago } from "../lib/time";

/**
 * Data provenance (the mobile ui/home/HomeScreen.kt SourcesFooter): who reported what, when we
 * fetched it, and the radar attribution the tiles require. The web lists every source the server
 * proxies, including the ones only the glance and outlook cards use.
 */
export function SourcesFooter({ current, air, fetchedAt, meta }: {
  current: Current | null;
  air: AirResponse | null;
  fetchedAt: number | null;
  meta: Meta | null;
}) {
  const lines = [];
  if (current) {
    // weewx first (docs "weewx results carry the configured station name"): "Current: My WeeWX station".
    lines.push(`Current: ${current.source === "weewx"
      ? (current.stationName || "My WeeWX station")
      : current.source === "observation" ? "NWS observation" : "NWS forecast estimate"}`);
  }
  if (meta?.keys?.weewx && current?.source !== "weewx") lines.push("WeeWX home station configured (it answers when fresh)");
  lines.push("Forecast: National Weather Service");
  lines.push("Alerts: National Weather Service");
  lines.push("History: NOAA ACIS gridded data");
  lines.push("Rivers: USGS · Tides: NOAA CO-OPS");
  lines.push(`Air quality: ${air?.source === "airnow" ? "AirNow" : "Open-Meteo CAMS"}`);
  lines.push("Radar: NOAA/NWS via IEM");
  if (fetchedAt) lines.push(`Updated ${ago(fetchedAt)}`);
  if (meta) {
    const keys = Object.entries(meta.keys ?? {}).filter(([, on]) => on).map(([name]) => name);
    lines.push(`SuperAwesomeMagicalWeather v${meta.version}${keys.length ? ` · server keys: ${keys.join(", ")}` : ""}`);
  }
  return (
    <footer className="sources">
      {lines.map((line) => <p key={line}>{line}</p>)}
    </footer>
  );
}
