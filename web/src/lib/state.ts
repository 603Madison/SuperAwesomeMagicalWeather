import { useEffect, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "./api";
import type {
  AirResponse, AuroraResponse, Current, ForecastResponse, HistoryResponse, Meta, Nowcast,
  PlaceInfo, PollenResponse, RadarFrames, RiversResponse, TidesResponse, WeatherAlertItem,
} from "./types";

/**
 * Everything personal lives in localStorage (no accounts, per docs/server-api.md):
 * units, theme, saved places, last place, rail collapse. `sort` keeps the Places list stable
 * across renames, the way the mobile LocationStore orders them. Keys are namespaced samw-*.
 */
export interface Place {
  nickname: string;
  lat: number;
  lon: number;
  sort: number;
}

interface SettingsState {
  units: "us" | "metric";
  theme: "system" | "light" | "dark";
  /** Settings › Bold text, the family's web convention: every weight becomes Bold. */
  boldText: boolean;
  places: Place[];
  /** Nickname of the shown place; null until onboarding picks one. */
  active: string | null;
  /** The desktop left rail can fold to an icon strip; a setting, not a whim of the moment. */
  railCollapsed: boolean;
  setUnits: (units: "us" | "metric") => void;
  setTheme: (theme: "system" | "light" | "dark") => void;
  setBoldText: (bold: boolean) => void;
  setRailCollapsed: (collapsed: boolean) => void;
  addPlace: (place: Omit<Place, "sort">) => boolean;
  renamePlace: (nickname: string, next: string) => void;
  removePlace: (nickname: string) => void;
  /** Swap with the neighbour in the list; delta is -1 (up) or +1 (down). */
  movePlace: (nickname: string, delta: number) => void;
  setActive: (nickname: string | null) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      units: navigator.language?.endsWith("-US") ? "us" : "metric",
      theme: "system",
      boldText: false,
      places: [],
      active: null,
      railCollapsed: false,
      setUnits: (units) => set({ units }),
      setTheme: (theme) => set({ theme }),
      setBoldText: (boldText) => set({ boldText }),
      setRailCollapsed: (railCollapsed) => set({ railCollapsed }),
      addPlace: (place) => {
        const state = get();
        const lat = Number(place.lat.toFixed(4));
        const lon = Number(place.lon.toFixed(4));
        // The mobile PlacesCode dedupe: within ~1 km is the same place, not a new one.
        const near = state.places.find((p) => Math.hypot(p.lat - lat, (p.lon - lon) * Math.cos((lat * Math.PI) / 180)) < 0.01);
        if (near) {
          set({ active: near.nickname });
          return false;
        }
        const next: Place = { nickname: place.nickname, lat, lon, sort: state.places.length };
        const existing = state.places.find((p) => p.nickname === place.nickname);
        if (existing) {
          set({
            places: state.places.map((p) => (p.nickname === place.nickname ? { ...p, lat, lon } : p)),
            active: place.nickname,
          });
          return true;
        }
        set({ places: [...state.places, next].sort((a, b) => a.sort - b.sort), active: next.nickname });
        return true;
      },
      renamePlace: (nickname, next) => {
        const clean = next.trim();
        if (!clean) return;
        set((state) => ({
          places: state.places.map((p) => (p.nickname === nickname ? { ...p, nickname: clean } : p)),
          active: state.active === nickname ? clean : state.active,
        }));
      },
      removePlace: (nickname) => {
        set((state) => {
          const places = state.places.filter((p) => p.nickname !== nickname).map((p, i) => ({ ...p, sort: i }));
          return { places, active: state.active === nickname ? (places[0]?.nickname ?? null) : state.active };
        });
      },
      movePlace: (nickname, delta) => {
        set((state) => {
          const places = [...state.places].sort((a, b) => a.sort - b.sort);
          const i = places.findIndex((p) => p.nickname === nickname);
          const j = i + delta;
          if (i < 0 || j < 0 || j >= places.length) return state;
          [places[i], places[j]] = [places[j], places[i]];
          return { places: places.map((p, k) => ({ ...p, sort: k })) };
        });
      },
      setActive: (active) => set({ active }),
    }),
    { name: "samw-web.settings" },
  ),
);

export const sortedPlaces = (places: Place[]) => [...places].sort((a, b) => a.sort - b.sort);

export const activePlace = (state: Pick<SettingsState, "places" | "active">): Place | null =>
  sortedPlaces(state.places).find((p) => p.nickname === state.active) ?? sortedPlaces(state.places)[0] ?? null;

/** The effective dark flag: Settings choice, or the OS while in system mode (mobile isAppInDarkTheme). */
export function useIsDark(): boolean {
  const mode = useSettings((s) => s.theme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mode === "system" ? systemDark : mode === "dark";
}

/** Nickname → rail temperature; fetched lazily after the active place loads. */
export interface RailTemp {
  tempC: number | null;
  at: number;
}

interface WeatherState {
  loading: boolean;
  error: string | null;
  /** Epoch ms of the last successful refresh, for "Updated …" and the 10-minute auto-refresh. */
  fetchedAt: number | null;
  /** "lat,lon" the in-flight refresh was asked for, and the last one that completed. Switching
   * places mid-load must not drop the new request or paint the old place's numbers. */
  requestKey: string | null;
  lastKey: string | null;
  place: PlaceInfo | null;
  current: Current | null;
  forecast: ForecastResponse | null;
  alerts: WeatherAlertItem[];
  nowcast: Nowcast | null;
  air: AirResponse | null;
  aurora: AuroraResponse | null;
  radar: RadarFrames | null;
  meta: Meta | null;
  history: HistoryResponse | null;
  rivers: RiversResponse | null;
  tides: TidesResponse | null;
  pollen: PollenResponse | null;
  railTemps: Record<string, RailTemp>;
  refresh: (lat: number, lon: number) => Promise<void>;
  /** Frames age on a 5-minute tick, so the Radar page can re-pull just these. */
  refreshRadar: () => Promise<void>;
  /** One /api/current per saved place, called after the main refresh settles (rail mini temps). */
  refreshRailTemps: () => Promise<void>;
}

/**
 * The mobile shared/.../data/WeatherService.kt refreshes everything in one pass; the web keeps
 * the same shape. Endpoints that only feed glance cards (history, rivers, tides, pollen, aurora,
 * air, nowcast, radar) failing is not an error — those cards simply hide, since the server can
 * legitimately answer pollen without a key.
 */
export const useWeather = create<WeatherState>()((set, get) => ({
  loading: false,
  error: null,
  fetchedAt: null,
  requestKey: null,
  lastKey: null,
  place: null,
  current: null,
  forecast: null,
  alerts: [],
  nowcast: null,
  air: null,
  aurora: null,
  radar: null,
  meta: null,
  history: null,
  rivers: null,
  tides: null,
  pollen: null,
  railTemps: {},

  refresh: async (lat, lon) => {
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (get().loading && get().requestKey === key) return; // duplicate of the running request
    set({ loading: true, error: null, requestKey: key });
    const [place, current, forecast, alerts, nowcast, air, aurora, radar, history, rivers, tides, pollen] = await Promise.allSettled([
      api.place(lat, lon), api.current(lat, lon), api.forecast(lat, lon), api.alerts(lat, lon),
      api.nowcast(lat, lon), api.air(lat, lon), api.aurora(), api.radarTimes(),
      api.history(lat, lon), api.rivers(lat, lon), api.tides(lat, lon),
      api.pollen(lat, lon),
    ]);
    if (get().requestKey !== key) return; // someone switched places mid-flight; theirs wins
    const fail = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? r.reason : null);
    const value = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
    // The core endpoints that make the Today screen; their failure is the message people see.
    const critical = [current, forecast, alerts].map(fail).find(Boolean);
    // Mobile MessageCard keeps the snapshot and adds "Showing the last saved data." — same place,
    // same right; a different place must never inherit the old place's numbers.
    const keep = get().lastKey === key;
    const prev = get();
    set({
      loading: false,
      error: critical ? String(critical instanceof Error ? critical.message : critical) : null,
      // "Updated …" stays honest: on a failed repeat for the same place it keeps the old stamp.
      fetchedAt: critical && keep ? prev.fetchedAt : Date.now(),
      lastKey: critical && keep ? prev.lastKey : key,
      // Never keep the previous place's info: switching places must not borrow its time zone.
      place: value(place),
      current: value(current) ?? (keep ? prev.current : null),
      forecast: value(forecast) ?? (keep ? prev.forecast : null),
      alerts: alerts.status === "fulfilled" ? alerts.value.alerts : keep ? prev.alerts : [],
      nowcast: value(nowcast) ?? (keep ? prev.nowcast : null),
      air: value(air) ?? (keep ? prev.air : null),
      aurora: value(aurora) ?? (keep ? prev.aurora : null),
      radar: value(radar) ?? (keep ? prev.radar : null),
      history: value(history) ?? (keep ? prev.history : null),
      rivers: value(rivers) ?? (keep ? prev.rivers : null),
      tides: value(tides) ?? (keep ? prev.tides : null),
      pollen: value(pollen) ?? (keep ? prev.pollen : null),
    });
    if (get().meta === null) {
      void api.meta().then((meta) => set({ meta })).catch(() => { /* the footer just won't show a version */ });
    }
  },

  refreshRadar: async () => {
    const radar = await api.radarTimes().catch(() => null);
    if (radar) set({ radar });
  },

  refreshRailTemps: async () => {
    // The rail shows a mini temperature per saved place; the places list lives in the settings store.
    const { places } = useSettings.getState();
    const { railTemps, fetchedAt } = get();
    for (const p of places.slice(0, 8)) {
      if (railTemps[p.nickname]?.at === fetchedAt) continue;
      const current = await api.current(p.lat, p.lon).catch(() => null);
      if (!current) continue;
      set((s) => ({ railTemps: { ...s.railTemps, [p.nickname]: { tempC: current.temperatureC, at: fetchedAt ?? Date.now() } } }));
    }
  },
}));
