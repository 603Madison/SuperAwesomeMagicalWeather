import { useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { api } from "../lib/api";
import type { GeoResult } from "../lib/types";

/**
 * Geocoder search hitting /api/geo/search; the server also accepts "lat, lon" as the whole
 * query (single coordinate result), the same escape hatch as mobile LocationsScreen.
 */
export function PlaceSearch({ onPick, autoFocus = false }: { onPick: (result: GeoResult) => void; autoFocus?: boolean }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setBusy(true);
    setError(null);
    try {
      const found = await api.geoSearch(q);
      setResults(found.results);
      if (found.results.length === 0) setError("No matches. Try a city name, or paste \"40.71, -74.01\".");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="place-search">
      <form onSubmit={(e) => void search(e)} role="search">
        <input
          type="search"
          value={query}
          autoFocus={autoFocus}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="City, or lat, lon"
          aria-label="Search for a place"
        />
        <button type="submit" className="icon-button" aria-label="Search" disabled={busy}>
          <Search size={18} />
        </button>
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
      {results && (
        <ul className="result-list">
          {results.map((r) => (
            <li key={`${r.name}-${r.lat}-${r.lon}`}>
              <button type="button" onClick={() => onPick(r)}>
                <strong>{r.name}</strong>
                <span className="muted">{[r.admin1, r.country].filter(Boolean).join(", ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
