import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Pause, Play, Satellite } from "lucide-react";
import { activePlace, useIsDark, useSettings, useWeather } from "../lib/state";
import { alertColor } from "../lib/theme";
import { alertCategory } from "../lib/api";
import { alertSpot, describeSpot, parseRings } from "../lib/geo";
import { isDaylight } from "../lib/solar";
import { Formatter } from "../lib/units";
import type { RadarFrame, RadarFrames } from "../lib/types";
import { instant } from "../lib/time";

/** The mobile ui/.../WeatherColors.kt RadarLegend (dBZ → color), as hard stops for the legend bar. */
const DBZ: [number, string][] = [
  [5, "#04E9E7"], [10, "#019FF4"], [15, "#0300F4"], [20, "#02FD02"], [25, "#01C501"], [30, "#008E00"],
  [35, "#FDF802"], [40, "#E5BC00"], [45, "#FD9500"], [50, "#FD0000"], [55, "#D40000"], [60, "#BC0000"],
  [65, "#F800FD"], [70, "#9854C6"],
];
const legendGradient = `linear-gradient(90deg, ${DBZ.map(
  ([v, c]) => `${c} ${(((v - 5) / 65) * 100).toFixed(1)}%`,
).join(", ")})`;

/** The IEM slippy path, e.g. …/1.0.0/nexrad-n0q-900913-m05m/{z}/{x}/{y}.png (past and future alike). */
const tileUrl = (radar: RadarFrames, layer: string) => `${radar.base}/${layer}/{z}/{x}/{y}.png`;

/**
 * The basemap the desktop app draws under the radar (RadarMap.desktop.kt): USGS The National
 * Map topographic tiles, public domain, no key. Note the ArcGIS {z}/{y}/{x} order — Leaflet
 * substitutes the placeholders by name, so the template is used verbatim.
 */
const BASE_TEMPLATE = "https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}";

/**
 * The phone's nowCOAST GOES underlay (core/.../radar/Radar.kt SatelliteImagery): WMS, latest
 * scan, and the AUTO rule — goes_visible_imagery by day, goes_longwave_imagery at night (visible
 * is black after dark). The app resolves AUTO with Solar.isDaylight at the map center; this page
 * does the same (lib/solar.ts), so "day" here means the sun above the −0.833° horizon at that
 * longitude — local time at the center, not the viewer's clock.
 */
const NOWCOAST_WMS = "https://nowcoast.noaa.gov/geoserver/satellite/wms";
const SAT_VISIBLE = "goes_visible_imagery";
const SAT_LONGWAVE = "goes_longwave_imagery";
const SAT_ATTRIBUTION = "GOES: NOAA nowCOAST";
/** Pane stacking (same leaflet-pane, higher zIndex paints later): basemap 1 < satellite 2 < reflectivity 3. */
const Z_BASE = 1;
const Z_SATELLITE = 2;
const Z_REFLECTIVITY = 3;

/** The desktop's Radar.kt RADAR_ALPHA 0.75 over the darkened basemap; full strength in light. */
const radarAlpha = (dark: boolean) => (dark ? 0.78 : 1);

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Playback speeds; 800 ms is the mobile RadarViewModel ticker. */
const SPEEDS = [1600, 800, 400] as const;
const SPEED_LABEL = ["0.5×", "1×", "2×"];

function frameLabel(epochMs: number, timeZone: string | null): string {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: timeZone ?? undefined, hour: "numeric", minute: "2-digit" })
      .format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleTimeString();
  }
}

/**
 * The Radar workspace: a full-bleed map under the top bar with a 320 px alerts panel you can
 * fly from, a floating playback pill (play/pause, speed, frame slider, Past/Future, Latest) and
 * the dBZ legend as a corner card. Space toggles play, ←/→ step frames. The overlay keeps the
 * past frames the mobile ticker animates and adds the contract's HRRR future frames after a
 * "now" tick; alert polygons are an independent vector layer, so future frames don't touch them.
 */
export function Radar() {
  const units = useSettings((s) => s.units);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const radar = useWeather((s) => s.radar);
  const alerts = useWeather((s) => s.alerts);
  const placeInfo = useWeather((s) => s.place);
  const refreshRadar = useWeather((s) => s.refreshRadar);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const f = useMemo(() => new Formatter(units), [units]);
  const zone = placeInfo?.timeZone ?? null;

  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<[L.TileLayer, L.TileLayer] | null>(null);
  const urlsRef = useRef<[string, string]>(["", ""]);
  const shownRef = useRef(0);
  const shapesRef = useRef<L.Layer | null>(null);
  const pinRef = useRef<L.CircleMarker | null>(null);
  const satRef = useRef<L.TileLayer.WMS | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [satellite, setSatellite] = useState(false);
  const [viewTick, setViewTick] = useState(0);
  const satKindRef = useRef<string | null>(null);
  const touched = useRef(false);
  const dark = useIsDark();
  const darkRef = useRef(dark);

  // One timeline: past frames first, then the HRRR future-cast frames; chronological within each.
  const past = useMemo(() => (radar ? [...radar.frames].sort((a, b) => a.epochMs - b.epochMs) : []), [radar]);
  const future = useMemo(() => (radar?.future ? [...radar.future].sort((a, b) => a.epochMs - b.epochMs) : []), [radar]);
  const all = useMemo<RadarFrame[]>(() => [...past, ...future], [past, future]);
  const nowBoundary = past.length; // index of the first future frame
  const frame = all[Math.min(pos, all.length - 1)];

  useEffect(() => {
    if (!radar && !useWeather.getState().loading) void refreshRadar();
  }, [radar, refreshRadar]);

  // Build the map once the host exists; the two tile layers alternate for the crossfade.
  // It can't be a mount-only effect: via a deep link, `home` (and this div with it) arrives a
  // tick after the first render, so a `[]` effect used to run while hostRef was still null and
  // the map never came up (blank radar).
  useEffect(() => {
    if (!home || !hostRef.current || mapRef.current) return;
    const map = L.map(hostRef.current, {
      center: [home.lat, home.lon],
      zoom: 6.5,
      zoomSnap: 0.5,
      maxZoom: useWeather.getState().radar?.maxZoom ?? 7,
      attributionControl: true,
      zoomControl: false, // placed top-right below, so the dBZ card keeps the bottom-left corner
      // Leaflet's tile fade is a map-level option: with reduced motion no tile layer (the
      // satellite underlay included) fades — hard swaps only, the same policy as the crossfade.
      fadeAnimation: !reduceMotion(),
    });
    L.control.zoom({ position: "topright" }).addTo(map);
    // Basemap below, added before the reflectivity layers so it sits under them in the tile pane.
    L.tileLayer(BASE_TEMPLATE, {
      minZoom: 3, maxNativeZoom: 12, maxZoom: 15, opacity: 0.95, zIndex: Z_BASE, className: "samw-basemap",
    }).addTo(map);
    map.attributionControl.addAttribution("Basemap: USGS The National Map");
    map.attributionControl.addAttribution("Radar: NOAA/NWS via IEM");
    // The satellite AUTO layer follows the map center (the phone resolves it per location).
    map.on("moveend", () => setViewTick((t) => t + 1));
    mapRef.current = map;
    // The full-bleed layout gives the map its size after the first paint; Leaflet needs to know.
    const nudge = window.setTimeout(() => map.invalidateSize(), 60);
    return () => window.clearTimeout(nudge);
  }, [home]);

  // Tearing down belongs to unmount alone, not to place switches.
  useEffect(() => () => {
    mapRef.current?.remove();
    mapRef.current = null;
    layersRef.current = null;
    pinRef.current = null;
    satRef.current = null;
  }, []);

  // Follow the place: recenter (keep the user's zoom/pan otherwise) and park the pin on it.
  // Deliberately not keyed on `radar` — new frames must not yank the map around.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !home) return;
    map.setView([home.lat, home.lon], map.getZoom(), { animate: !reduceMotion() });
    pinRef.current?.remove();
    pinRef.current = L.circleMarker([home.lat, home.lon], {
      radius: 6, color: "#ffffff", weight: 2, fillColor: "#2563EB", fillOpacity: 1,
    }).addTo(map).bindTooltip("You", { permanent: false, direction: "top" });
  }, [home]);

  // Frames age on a 5-minute tick (docs /api/radar/times); the app-wide 10-min refresh is not enough.
  useEffect(() => {
    const timer = window.setInterval(() => void refreshRadar(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [refreshRadar]);

  // The satellite underlay: added while the pill is on (never persisted, like the phone's session
  // toggle), re-resolving the AUTO layer (visible by day / longwave IR at night, by daylight at the
  // map center) on pan, on the 5-minute radar tick (a day/night flip must not leave black tiles),
  // and on the toggle itself. zIndex keeps it above the basemap, below the reflectivity pair.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!satellite) {
      satRef.current?.remove();
      satRef.current = null;
      if (satKindRef.current != null) {
        map.attributionControl.removeAttribution(SAT_ATTRIBUTION);
        satKindRef.current = null;
      }
      return;
    }
    const c = map.getCenter();
    const layer = isDaylight(c.lat, c.lng, new Date()) ? SAT_VISIBLE : SAT_LONGWAVE;
    if (!satRef.current) {
      satRef.current = L.tileLayer.wms(NOWCOAST_WMS, {
        layers: layer,
        format: "image/png",
        transparent: true,
        version: "1.3.0",
        opacity: 0.95,
        zIndex: Z_SATELLITE,
        // Fade is map-level (set above): with reduced-motion no tile layer fades, hard swaps only.
      }).addTo(map);
      map.attributionControl.addAttribution(SAT_ATTRIBUTION);
      satKindRef.current = layer;
    } else if (satKindRef.current !== layer) {
      satRef.current.setParams({ layers: layer });
      satKindRef.current = layer;
    }
  }, [satellite, viewTick, radar]);

  // Start on the newest past frame; IEM keeps ~24 h and the latest frame may lag a few minutes.
  useEffect(() => {
    if (past.length > 0 && !touched.current) setPos(past.length - 1);
  }, [past.length]);

  // Point both layers at the selected frame and swap opacities (crossfade unless motion is reduced).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !radar || all.length === 0) return;
    const url = tileUrl(radar, frame.layer);
    const alpha = radarAlpha(darkRef.current);
    if (!layersRef.current) {
      const opts = { maxZoom: radar.maxZoom ?? 7, zIndex: Z_REFLECTIVITY };
      const a = L.tileLayer(url, opts).addTo(map);
      const b = L.tileLayer(url, opts).addTo(map);
      a.setOpacity(alpha);
      b.setOpacity(0);
      layersRef.current = [a, b];
      urlsRef.current = [url, url];
      shownRef.current = 0;
      return;
    }
    const layers = layersRef.current;
    const shown = shownRef.current;
    if (urlsRef.current[shown] === url) return;
    const live = layers[shown];
    const idle = layers[shown === 0 ? 1 : 0];
    const swap = () => {
      idle.setOpacity(alpha);
      live.setOpacity(0);
      shownRef.current = shown === 0 ? 1 : 0;
    };
    idle.setUrl(url);
    urlsRef.current[shown === 0 ? 1 : 0] = url;
    if (reduceMotion()) swap();
    else idle.once("load", swap);
  }, [pos, radar, all, frame]);

  // Light ↔ dark while the page is open: the shown reflectivity layer follows the desktop's alpha.
  useEffect(() => {
    darkRef.current = dark;
    const layers = layersRef.current;
    if (layers) layers[shownRef.current].setOpacity(radarAlpha(dark));
  }, [dark]);

  // Alert polygons: one vector layer per alert so each keeps its category color (parity with the
  // mobile AlertsScreen; independent of which frame the raster shows).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    shapesRef.current?.remove();
    const group = L.layerGroup();
    let any = false;
    for (const alert of alerts) {
      if (!alert.geometry?.type) continue;
      const color = alertColor(alert);
      L.geoJSON(
        { type: "Feature", properties: {}, geometry: alert.geometry as unknown as GeoJSON.Geometry } as GeoJSON.Feature,
        { style: { color, weight: 1.5, fillColor: color, fillOpacity: 0.08 } },
      ).addTo(group);
      any = true;
    }
    shapesRef.current = any ? group.addTo(map) : null;
  }, [alerts]);

  // Play: loop within the current segment (past frames, or the future tail).
  useEffect(() => {
    if (!playing || all.length === 0) return;
    const from = pos >= nowBoundary ? nowBoundary : 0;
    const to = pos >= nowBoundary ? all.length - 1 : nowBoundary - 1;
    if (to < from) return;
    const timer = window.setInterval(
      () => setPos((i) => (i >= to || i < from ? from : i + 1)),
      SPEEDS[speed],
    );
    return () => window.clearInterval(timer);
  }, [playing, speed, all.length, nowBoundary, pos >= nowBoundary]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard: space = play/pause, ←/→ = step frames (r and the tab keys are handled app-wide).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p); }
      else if (e.key === "ArrowRight") { e.preventDefault(); touched.current = true; setPlaying(false); setPos((i) => Math.min(i + 1, all.length - 1)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); touched.current = true; setPlaying(false); setPos((i) => Math.max(i - 1, 0)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [all.length]);

  if (!home) return <p className="muted pad">Add a place first (⌘K).</p>;
  const inFuture = pos >= nowBoundary && future.length > 0;
  const isLatest = pos === nowBoundary - 1;

  const flyToAlert = (alert: (typeof alerts)[number]) => {
    const rings = parseRings(alert.geometry);
    if (!rings || !mapRef.current) return;
    const pts = rings.flat().map((p) => [p.lat, p.lon] as [number, number]);
    mapRef.current.flyToBounds(L.latLngBounds(pts).pad(0.15), { duration: reduceMotion() ? 0 : 0.6 });
  };

  return (
    <div className="radar-layout">
      <div className="radar-map">
        <div ref={hostRef} className="radar-host" role="application" aria-label={`NEXRAD radar near ${home.nickname}`} />

        {all.length === 0 && (
          <div className="radar-empty muted">{useWeather.getState().loading ? "Loading radar frames…" : "Radar frames aren't available right now."}</div>
        )}

        <div className="dbz-card" aria-hidden="true">
          <p>dBZ</p>
          <div className="dbz-bar" style={{ backgroundImage: legendGradient }} />
          <div className="dbz-ticks">
            {DBZ.map(([v], i) => (i % 3 === 0 ? <span key={v}>{v}</span> : null))}
          </div>
          <p className="fineprint">Reflectivity (dBZ) · NOAA/NWS via IEM{satellite ? " · GOES: NOAA nowCOAST" : ""}</p>
        </div>

        {all.length > 0 && (
          <div className="radar-pill" role="group" aria-label="Radar playback">
            <button type="button" className="icon-button" aria-label={playing ? "Pause animation (space)" : "Play animation (space)"} onClick={() => setPlaying((p) => !p)}>
              {playing ? <Pause size={17} /> : <Play size={17} />}
            </button>
            <button type="button" className="radar-speed" onClick={() => setSpeed((s) => (s + 1) % SPEEDS.length)} title="Playback speed" aria-label={`Playback speed ${SPEED_LABEL[speed]}`}>
              {SPEED_LABEL[speed]}
            </button>
            <div className="radar-slider" style={{ "--boundary": `${nowBoundary > 1 ? ((nowBoundary - 0.5) / (all.length - 1)) * 100 : 0}%` } as CSSProperties}>
              <input
                type="range"
                min={0}
                max={all.length - 1}
                value={Math.min(pos, all.length - 1)}
                onChange={(e) => { touched.current = true; setPlaying(false); setPos(Number(e.target.value)); }}
                aria-label="Radar frame time"
              />
              <div className="radar-times">
                <span>{frame ? frameLabel(frame.epochMs, zone) : ""}</span>
                <span className={`radar-state ${isLatest ? "latest" : ""} ${inFuture ? "future" : ""}`}>
                  {isLatest ? "Latest" : inFuture ? "Forecast" : "Past"}
                </span>
              </div>
            </div>
            <div className="radar-seg" role="group" aria-label="Past or future frames">
              <button type="button" className={!inFuture ? "on" : ""} onClick={() => { setPlaying(false); setPos(Math.max(nowBoundary - 1, 0)); }}>Past</button>
              <button type="button" className={inFuture ? "on" : ""} disabled={future.length === 0}
                title={future.length === 0 ? "No future run available" : "HRRR forecast frames"}
                onClick={() => { setPlaying(false); setPos(nowBoundary); }}>Future</button>
            </div>
            <button
              type="button"
              className={`radar-sat-toggle ${satellite ? "on" : ""}`}
              aria-pressed={satellite}
              title={satellite
                ? `Satellite underlay: ${satKindRef.current === SAT_LONGWAVE ? "infrared (night)" : "visible (day)"} imagery — turn off`
                : "GOES satellite underlay (visible by day, infrared at night) — turn on"}
              onClick={() => setSatellite((v) => !v)}
            >
              <Satellite size={15} aria-hidden="true" /> Satellite
            </button>
            <button type="button" className="text-button" onClick={() => { setPlaying(false); setPos(nowBoundary - 1); }} disabled={isLatest}>
              Latest
            </button>
          </div>
        )}
      </div>

      <aside className="radar-alerts" aria-label="Active alerts">
        <h2>Active alerts <span className="muted">{alerts.length}</span></h2>
        {alerts.length === 0 ? (
          <p className="muted">Nothing is in effect for {home.nickname}. Radar runs every 5 minutes.</p>
        ) : (
          <ul>
            {[...alerts]
              .sort((a, b) => ORDER.indexOf(alertCategory(a)) - ORDER.indexOf(alertCategory(b)))
              .map((alert) => {
                const color = alertColor(alert);
                const spot = describeSpot(alertSpot(alert, { lat: home.lat, lon: home.lon }), alert, f);
                const until = alert.ends ?? alert.expires;
                return (
                  <li key={alert.id}>
                    <button type="button" className="radar-alert" style={{ borderLeftColor: color }} onClick={() => flyToAlert(alert)}>
                      <span className="radar-alert-event" style={{ color }}>{alert.event}</span>
                      {spot && <span className="radar-alert-spot">{spot}</span>}
                      {until && <span className="muted fineprint">Until {instant(until, zone)} →</span>}
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
        <p className="fineprint muted">Click an alert to fly to its area. Storm-based polygons from NWS.</p>
      </aside>
    </div>
  );
}

const ORDER = ["warning", "watch", "advisory", "statement", "other"];
