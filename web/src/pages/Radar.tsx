import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Pause, Play } from "lucide-react";
import { activePlace, useSettings, useWeather } from "../lib/state";
import { alertColor } from "../lib/theme";
import type { RadarFrames } from "../lib/types";
import { WeatherCard } from "../components/WeatherCard";

/** ui/WeatherColors.kt RadarLegend (dBZ → color), as a hard-stop CSS gradient for the legend bar. */
const DBZ: [number, string][] = [
  [5, "#04E9E7"], [10, "#019FF4"], [15, "#0300F4"], [20, "#02FD02"], [25, "#01C501"], [30, "#008E00"],
  [35, "#FDF802"], [40, "#E5BC00"], [45, "#FD9500"], [50, "#FD0000"], [55, "#D40000"], [60, "#BC0000"],
  [65, "#F800FD"], [70, "#9854C6"],
];
const legendGradient = `linear-gradient(90deg, ${DBZ.map(
  ([v, c]) => `${c} ${(((v - 5) / 65) * 100).toFixed(1)}%`,
).join(", ")})`;

/** The IEM slippy path, e.g. …/1.0.0/nexrad-n0q-900913/nexrad-n0q-900913-m05/{z}/{x}/{y}.png */
const tileUrl = (radar: RadarFrames, layer: string) => `${radar.base}/${layer}/{z}/{x}/{y}.png`;

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function frameLabel(epochMs: number, timeZone: string | null): string {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: timeZone ?? undefined, hour: "numeric", minute: "2-digit" })
      .format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleTimeString();
  }
}

/**
 * The Radar tab: a Leaflet map with only the IEM NEXRAD overlay (the server's CSP allows no other
 * external imagery), a frame slider with play/pause, an opacity crossfade between frames, the dBZ
 * legend, and active alert polygons tinted by category.
 */
export function Radar() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const radar = useWeather((s) => s.radar);
  const alerts = useWeather((s) => s.alerts);
  const placeInfo = useWeather((s) => s.place);
  const refreshRadar = useWeather((s) => s.refreshRadar);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const zone = placeInfo?.timeZone ?? null;

  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<[L.TileLayer, L.TileLayer] | null>(null);
  const urlsRef = useRef<[string, string]>(["", ""]);
  const shownRef = useRef(0);
  const shapesRef = useRef<L.Layer | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const touched = useRef(false);

  // Frames chronological: the slider walks 5-minute steps toward the latest, selected last.
  const frames = useMemo(
    () => (radar ? [...radar.frames].sort((a, b) => a.epochMs - b.epochMs) : []),
    [radar],
  );

  useEffect(() => {
    if (!radar && !useWeather.getState().loading) void refreshRadar();
  }, [radar, refreshRadar]);

  // Build the map once; the two tile layers are created lazily with the first frame and
  // alternate, so a new frame fades over the old one.
  useEffect(() => {
    if (!hostRef.current || mapRef.current) return;
    const map = L.map(hostRef.current, {
      center: home ? [home.lat, home.lon] : [39, -98],
      zoom: 6.5,
      zoomSnap: 0.5,
      maxZoom: useWeather.getState().radar?.maxZoom ?? 7,
      attributionControl: true,
      zoomControl: true,
    });
    map.attributionControl.addAttribution("Radar: NOAA/NWS via IEM");
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
    // Rebuilding on radar/place identity churns the map; refs below keep the live values instead.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (map && home) map.setView([home.lat, home.lon], map.getZoom(), { animate: !reduceMotion() });
  }, [home, radar]);

  // Start on the newest frame; IEM keeps ~24 h, the contract returns the latest 24 ticks.
  useEffect(() => {
    if (frames.length > 0 && !touched.current) setIndex(frames.length - 1);
  }, [frames.length]);

  // Point both layers at the selected frame and swap opacities (crossfade unless motion is reduced).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !radar || frames.length === 0) return;
    const frame = frames[Math.min(index, frames.length - 1)];
    const url = tileUrl(radar, frame.layer);
    if (!layersRef.current) {
      const opts = { maxZoom: radar.maxZoom ?? 7 };
      const a = L.tileLayer(url, opts).addTo(map);
      const b = L.tileLayer(url, opts).addTo(map);
      b.setOpacity(0);
      layersRef.current = [a, b];
      urlsRef.current = [url, url];
      shownRef.current = 0;
      return;
    }
    const layers = layersRef.current;
    const shown = shownRef.current;
    if (urlsRef.current[shown] === url) return;
    const active = layers[shown];
    const idle = layers[shown === 0 ? 1 : 0];
    const swap = () => {
      idle.setOpacity(1);
      active.setOpacity(0);
      shownRef.current = shown === 0 ? 1 : 0;
    };
    idle.setUrl(url);
    urlsRef.current[shown === 0 ? 1 : 0] = url;
    if (reduceMotion()) swap();
    else idle.once("load", swap);
  }, [index, radar, frames]);

  // Alert polygons, one layer per alert so each keeps its category color (AlertsScreen parity).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    shapesRef.current?.remove();
    const group = L.layerGroup();
    for (const alert of alerts.filter((a) => a.geometry?.type)) {
      const color = alertColor(alert);
      L.geoJSON(
        { type: "Feature", properties: {}, geometry: alert.geometry as unknown as GeoJSON.Geometry } as GeoJSON.Feature,
        { style: { color, weight: 1.5, fillColor: color, fillOpacity: 0.08 } },
      ).addTo(group);
    }
    if (alerts.some((a) => a.geometry?.type)) {
      shapesRef.current = group.addTo(map);
    } else {
      shapesRef.current = null;
    }
  }, [alerts, radar]);

  // Play: walk the frames like the mobile RadarViewModel ticker.
  useEffect(() => {
    if (!playing || frames.length === 0) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % frames.length), 800);
    return () => window.clearInterval(timer);
  }, [playing, frames.length]);

  if (!home) return <p className="muted pad">Pick a place first on the Today tab.</p>;

  const current = frames[Math.min(index, frames.length - 1)];
  const latest = frames[frames.length - 1];

  return (
    <div className="stack">
      <div className="radar-frame">
        <div ref={hostRef} className="leaflet-host" role="application" aria-label={`NEXRAD radar near ${home.nickname}`} />
      </div>
      {!radar || frames.length === 0 ? (
        <p className="muted">Radar frames aren't available right now.</p>
      ) : (
        <WeatherCard
          title="Past hour"
          action={
            <div className="radar-controls">
              <button
                type="button"
                className="icon-button"
                aria-label={playing ? "Pause animation" : "Play animation"}
                onClick={() => setPlaying((p) => !p)}
              >
                {playing ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <button
                type="button"
                className="text-button"
                onClick={() => { setPlaying(false); setIndex(frames.length - 1); }}
                disabled={index === frames.length - 1}
              >
                Latest
              </button>
            </div>
          }
        >
          <div className="radar-slider-row">
            <input
              type="range"
              min={0}
              max={frames.length - 1}
              value={Math.min(index, frames.length - 1)}
              onChange={(e) => { touched.current = true; setPlaying(false); setIndex(Number(e.target.value)); }}
              aria-label="Radar frame time"
            />
            <span className="radar-time" aria-live="polite">
              {current ? frameLabel(current.epochMs, zone) : ""}
              {index === frames.length - 1 && current ? " · latest" : ""}
            </span>
            {latest && <span className="muted fineprint">Frames every 5 min, latest {frameLabel(latest.epochMs, zone)}</span>}
          </div>
          <div className="dbz-legend" aria-hidden="true">
            <div className="dbz-bar" style={{ backgroundImage: legendGradient }} />
            <div className="dbz-ticks">
              {DBZ.map(([v], i) => (i % 3 === 0 ? <span key={v}>{v}</span> : null))}
            </div>
            <p className="fineprint muted">Reflectivity (dBZ) · Radar: NOAA/NWS via IEM</p>
          </div>
        </WeatherCard>
      )}
    </div>
  );
}
