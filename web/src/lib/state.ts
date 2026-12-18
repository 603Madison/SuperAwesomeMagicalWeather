import { useEffect, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "./api";
import type {
  AirResponse, AuroraResponse, Current, ForecastResponse, Meta, Nowcast,
  PlaceInfo, RadarFrames, WeatherAlertItem,
} from "./types";

/**
 * Everything personal lives in localStorage (no accounts, per docs/server-api.md):
 * units, theme, saved places, last place. `sort` keeps the Places list stable
 * across renames, the way LocationStore orders them on mobile.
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
  places: Place[];
  /** Nickname of the shown place; null until onboarding picks one. */
  active: string | null;
  setUnits: (units: "us" | "metric") => void;
  setTheme: (theme: "system" | "light" | "dark") => void;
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
      places: [],
      active: null,
      setUnits: (units) => set({ units }),
      setTheme: (theme) => set({ theme }),
      addPlace: (place) => {
        const state = get();
        const lat = Number(place.lat.toFixed(4));
        const lon = Number(place.lon.toFixed(4));
        // PlacesCode on mobile: within ~1 km is the same place, not a new one.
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
    { name: "northvane.web.settings" },
  ),
);

export const sortedPlaces = (places: Place[]) => [...places].sort((a, b) => a.sort - b.sort);

export const activePlace = (state: Pick<SettingsState, "places" | "active">): Place | null =>
  sortedPlaces(state.places).find((p) => p.nickname === state.active) ?? sortedPlaces(state.places)[0] ?? null;

/** The effective dark flag: Settings choice, or the OS while in system mode (isAppInDarkTheme on mobile). */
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

interface WeatherState {
  loading: boolean;
  error: string | null;
  /** Epoch ms of the last successful refresh, for "Updated …" and the 10-minute auto-refresh. */
  fetchedAt: number | null;
  place: PlaceInfo | null;
  current: Current | null;
  forecast: ForecastResponse | null;
  alerts: WeatherAlertItem[];
  nowcast: Nowcast | null;
  air: AirResponse | null;
  aurora: AuroraResponse | null;
  radar: RadarFrames | null;
  meta: Meta | null;
  refresh: (lat: number, lon: number) => Promise<void>;
  /** Frames age on a 5-minute tick, so the Radar page can re-pull just these. */
  refreshRadar: () => Promise<void>;
}

export const useWeather = create<WeatherState>()((set, get) => ({
  loading: false,
  error: null,
  fetchedAt: null,
  place: null,
  current: null,
  forecast: null,
  alerts: [],
  nowcast: null,
  air: null,
  aurora: null,
  radar: null,
  meta: null,

  refresh: async (lat, lon) => {
    if (get().loading) return;
    set({ loading: true, error: null });
    const [place, current, forecast, alerts, nowcast, air, aurora, radar] = await Promise.allSettled([
      api.place(lat, lon), api.current(lat, lon), api.forecast(lat, lon), api.alerts(lat, lon),
      api.nowcast(lat, lon), api.air(lat, lon), api.aurora(), api.radarTimes(),
    ]);
    const fail = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? r.reason : null);
    // The core endpoints that make the Today screen; their failure is the message people see.
    const critical = [current, forecast, alerts].map(fail).find(Boolean);
    set({
      loading: false,
      error: critical ? String(critical instanceof Error ? critical.message : critical) : null,
      fetchedAt: Date.now(),
      place: place.status === "fulfilled" ? place.value : get().place,
      current: current.status === "fulfilled" ? current.value : null,
      forecast: forecast.status === "fulfilled" ? forecast.value : null,
      alerts: alerts.status === "fulfilled" ? alerts.value.alerts : [],
      nowcast: nowcast.status === "fulfilled" ? nowcast.value : null,
      air: air.status === "fulfilled" ? air.value : null,
      aurora: aurora.status === "fulfilled" ? aurora.value : null,
      radar: radar.status === "fulfilled" ? radar.value : null,
    });
    if (get().meta === null) {
      void api.meta().then((meta) => set({ meta })).catch(() => { /* the footer just won't show a version */ });
    }
  },

  refreshRadar: async () => {
    const radar = await api.radarTimes().catch(() => null);
    if (radar) set({ radar });
  },
}));
