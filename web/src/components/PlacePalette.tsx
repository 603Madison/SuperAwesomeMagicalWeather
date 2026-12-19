import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { LocateFixed, Plus, Search, CornerDownLeft } from "lucide-react";
import { api } from "../lib/api";
import { locateBrowser, placeNickname } from "../lib/locate";
import { sortedPlaces, useSettings } from "../lib/state";
import type { GeoResult } from "../lib/types";

interface Command {
  key: string;
  title: string;
  subtitle?: string;
  run: () => void;
}

/**
 * The desktop place switcher doubled as a launcher: ⌘/Ctrl-K opens this command-palette-style
 * overlay, showing saved places to jump to plus a live /api/geo/search to add more — the web
 * replacement for the mobile search screen, not a literal port of it.
 */
export function PlacePalette({ onClose }: { onClose: () => void }) {
  const places = useSettings((s) => s.places);
  const addPlace = useSettings((s) => s.addPlace);
  const setActive = useSettings((s) => s.setActive);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (r: GeoResult) => {
    addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon });
    onClose();
  };
  const useMyLocation = async () => {
    setError(null);
    try {
      pick(await locateBrowser());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't get a location.");
    }
  };

  // Debounced geocoder call while typing; "lat, lon" queries go straight through (docs /api/geo/search).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(q)) {
      setResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      setError(null);
      try {
        const found = await api.geoSearch(q);
        if (!cancelled) setResults(found.results);
      } catch (e) {
        if (!cancelled) {
          setResults(null);
          setError(e instanceof Error ? e.message : "Search failed.");
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const saved = useMemo(() => sortedPlaces(useSettings.getState().places), [places, query]);
  const commands: Command[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return [
        { key: "loc", title: "Use my location", subtitle: "Browser geolocation", run: () => void useMyLocation() },
        ...saved.map((p) => ({
          key: `saved-${p.nickname}`,
          title: p.nickname,
          subtitle: "Saved place — switch",
          run: () => { setActive(p.nickname); onClose(); },
        })),
      ];
    }
    const hits = saved
      .filter((p) => p.nickname.toLowerCase().includes(q))
      .map((p) => ({ key: `saved-${p.nickname}`, title: p.nickname, subtitle: "Saved place — switch", run: () => { setActive(p.nickname); onClose(); } }));
    const found = (results ?? []).map((r) => ({
      key: `geo-${r.name}-${r.lat}-${r.lon}`,
      title: r.name,
      subtitle: [r.admin1, r.country].filter(Boolean).join(", "),
      run: () => pick(r),
    }));
    return [...hits, ...found];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, results, saved]);

  useEffect(() => setCursor(0), [query, results]);

  const onKeys = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, commands.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (e.key === "Enter" && commands[cursor]) { e.preventDefault(); commands[cursor].run(); }
  };

  const showEmpty = query.trim().length >= 2 && !busy && commands.length === 0;
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search places" onKeyDown={onKeys}>
        <div className="palette-input-row">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="palette-results"
            placeholder={busy ? "Searching…" : "City or town, or paste “40.71, -74.01”"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>esc</kbd>
        </div>
        <ul id="palette-results" className="palette-list">
          {commands.map((c, i) => (
            <li key={c.key}>
              <button
                type="button"
                className={`palette-item ${i === cursor ? "cursor" : ""}`}
                onMouseEnter={() => setCursor(i)}
                onClick={c.run}
              >
                {query ? <Plus size={15} aria-hidden="true" /> : c.key === "loc" ? <LocateFixed size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
                <span className="palette-item-text">
                  <span className="palette-title">{c.title}</span>
                  {c.subtitle && <span className="palette-subtitle">{c.subtitle}</span>}
                </span>
                {i === cursor && <CornerDownLeft size={14} aria-hidden="true" className="palette-enter" />}
              </button>
            </li>
          ))}
          {showEmpty && <li className="palette-empty muted">No matches. Try a city name, or paste "40.71, -74.01".</li>}
          {error && <li className="palette-empty error-text" role="alert">{error}</li>}
        </ul>
        {!query && <p className="palette-hint muted">Enter adds a new place, or pick a saved one to switch. “lat, lon” works too.</p>}
      </div>
    </div>
  );
}
