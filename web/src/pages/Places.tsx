import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, LocateFixed, Pencil, Trash2 } from "lucide-react";
import { sortedPlaces, useSettings, useWeather } from "../lib/state";
import { locateBrowser, placeNickname } from "../lib/locate";
import { PlaceSearch } from "../components/PlaceSearch";
import { WeatherCard } from "../components/WeatherCard";
import type { Place } from "../lib/state";

/**
 * Places tab (LocationsScreen.kt on mobile): search to add, then rename, reorder and delete
 * the saved list; the check marks the place every other tab shows.
 */
export function Places() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const addPlace = useSettings((s) => s.addPlace);
  const renamePlace = useSettings((s) => s.renamePlace);
  const removePlace = useSettings((s) => s.removePlace);
  const movePlace = useSettings((s) => s.movePlace);
  const setActive = useSettings((s) => s.setActive);
  const [editing, setEditing] = useState<Place | null>(null);
  const [draft, setDraft] = useState("");
  const [locateError, setLocateError] = useState<string | null>(null);
  const list = useMemo(() => sortedPlaces(places), [places]);

  const useMyLocation = async () => {
    setLocateError(null);
    try {
      const r = await locateBrowser();
      addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon });
    } catch (e) {
      setLocateError(e instanceof Error ? e.message : "Couldn't get a location.");
    }
  };

  const commitRename = (place: Place) => {
    if (draft.trim() && draft.trim() !== place.nickname) renamePlace(place.nickname, draft.trim());
    setEditing(null);
  };

  return (
    <div className="stack panel-page">
      <WeatherCard title="Add a place">
        <PlaceSearch onPick={(r) => { addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon }); }} autoFocus />
        <button type="button" className="primary-button" onClick={() => void useMyLocation()}>
          <LocateFixed size={16} aria-hidden="true" /> Use my location
        </button>
        {locateError && <p className="error-text" role="alert">{locateError}</p>}
        <p className="fineprint muted">
          You can also type coordinates, like "40.71, -74.01". No accounts — places stay in this browser.
        </p>
      </WeatherCard>

      {list.length > 0 && (
        <WeatherCard title="Saved places">
          <ul className="place-list">
            {list.map((p, i) => (
              <li key={p.nickname}>
                {editing?.nickname === p.nickname ? (
                  <form
                    className="rename-form"
                    onSubmit={(e) => { e.preventDefault(); commitRename(p); }}
                  >
                    <input
                      value={draft}
                      autoFocus
                      aria-label={`Rename ${p.nickname}`}
                      onChange={(e) => setDraft(e.target.value)}
                      onBlur={() => commitRename(p)}
                    />
                    <button type="submit" className="icon-button" aria-label="Save name"><Check size={16} /></button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className={`place-row ${active === p.nickname ? "active" : ""}`}
                    onClick={() => setActive(p.nickname)}
                  >
                    {active === p.nickname && <Check size={16} aria-label="Shown place" />}
                    <span className="place-name">{p.nickname}</span>
                    <span className="muted fineprint">{p.lat.toFixed(2)}, {p.lon.toFixed(2)}</span>
                  </button>
                )}
                <span className="place-actions">
                  <button type="button" className="icon-button" aria-label={`Move ${p.nickname} up`} disabled={i === 0}
                    onClick={() => movePlace(p.nickname, -1)}>
                    <ArrowUp size={15} />
                  </button>
                  <button type="button" className="icon-button" aria-label={`Move ${p.nickname} down`} disabled={i === list.length - 1}
                    onClick={() => movePlace(p.nickname, 1)}>
                    <ArrowDown size={15} />
                  </button>
                  <button type="button" className="icon-button" aria-label={`Rename ${p.nickname}`}
                    onClick={() => { setEditing(p); setDraft(p.nickname); }}>
                    <Pencil size={15} />
                  </button>
                  <button type="button" className="icon-button danger" aria-label={`Delete ${p.nickname}`}
                    onClick={() => removePlace(p.nickname)}>
                    <Trash2 size={15} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </WeatherCard>
      )}
      <PlaceHint />
    </div>
  );
}

/** Small note with the coordinates' coverage, so people know why a far-off place may lack radar. */
function PlaceHint() {
  const placeInfo = useWeather((s) => s.place);
  if (!placeInfo) return null;
  return (
    <p className="fineprint muted">
      {placeInfo.covered
        ? `NWS coverage: forecast grid ${placeInfo.gridId ?? "?"}, radar ${placeInfo.radarStation ?? "?"}.`
        : "Outside National Weather Service coverage; the server uses its fallback source where configured."}
    </p>
  );
}
