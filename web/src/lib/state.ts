import { useEffect, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "./api";
import type { PaletteId } from "./theme";
import type {
  AirResponse, AuroraResponse, Current, FieldVar, ForecastResponse, HistoryResponse, Meta, Nowcast,
  AlertsResponse, PlaceInfo, PollenResponse, OutageResponse, RadarFrames, RiversResponse, TidesResponse, WeatherAlertItem,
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

/**
 * The Radar page's windy-style overlay choice (docs /api/field variables, plus "none"). It lives
 * in the settings store so it persists in localStorage (samw-web.settings, the store's own
 * samw- namespace) — a personal view choice, exactly like units and theme, default none. Older
 * persisted states without the key fall through zustand's merge to "none".
 */
export type LayerChoice = "none" | FieldVar;

interface SettingsState {
  units: "us" | "metric";
  theme: "system" | "light" | "dark";
  /** Settings › Bold text, the family's web convention: every weight becomes Bold. */
  boldText: boolean;
  /** Settings › Theme color, the family palettes (Aurora is the family default; Brand is ours). */
  palette: PaletteId;
  /**
   * Settings › Home heating: HeatType ids (lib/hazards.ts). Feeds the outage/pipe prep wording
   * exactly like the mobile HeatSources ("Your heat pump won't run without power…").
   */
  heating: string[];
  places: Place[];
  /** Nickname of the shown place; null until onboarding picks one. */
  active: string | null;
  /** The desktop left rail can fold to an icon strip; a setting, not a whim of the moment. */
  railCollapsed: boolean;
  /** Radar › weather layer (windy-style overlay); persisted like the other view choices. */
  layer: LayerChoice;
  setUnits: (units: "us" | "metric") => void;
  setTheme: (theme: "system" | "light" | "dark") => void;
  setBoldText: (bold: boolean) => void;
  setPalette: (palette: PaletteId) => void;
  setHeating: (heating: string[]) => void;
  setRailCollapsed: (collapsed: boolean) => void;
  setLayer: (layer: LayerChoice) => void;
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
      palette: "aurora" as PaletteId,
      heating: [] as string[],
      places: [],
      active: null,
      railCollapsed: false,
      layer: "none" as LayerChoice,
      setUnits: (units) => set({ units }),
      setTheme: (theme) => set({ theme }),
      setBoldText: (boldText) => set({ boldText }),
      setPalette: (palette) => set({ palette }),
      setHeating: (heating) => set({ heating }),
      setRailCollapsed: (railCollapsed) => set({ railCollapsed }),
      setLayer: (layer) => set({ layer }),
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
        const state = [...get().places].sort((a, b) => a.sort - b.sort);
        const i = state.findIndex((p) => p.nickname === nickname);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= state.length) return;
        [state[i], state[j]] = [state[j], state[i]];
        set({ places: state.map((p, k) => ({ ...p, sort: k })) });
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

/**
 * The mobile shared/.../data/WeatherService.kt refreshes everything in one pass; the web keeps
 * the same shape. Endpoints split in two tiers, because a slow upstream must never read as a
 * broken page (the 2.6.1 server images answer stale cache — and sometimes nothing — on hiccups):
 * - CRITICAL (place, current, forecast, alerts) feed the screens. The global error — the only
 *   thing that raises Today's banner — is set when the core view (current/forecast) delivered
 *   nothing AND no snapshot of this place is on screen yet.
 * - AUXILIARY (nowcast, air, aurora, radar, history, rivers, tides, pollen) feed glance cards.
 *   A failure keeps the previous value, records the slice in failedSlices (the amber top-bar
 *   pill), and gets one silent re-attempt ~5–8 s later. A kept value past STALE_AFTER_MS adds
 *   an "old data" note in its card header.
 */
const CRITICAL = ["place", "current", "forecast", "alerts"] as const;
const AUXILIARY = ["nowcast", "air", "aurora", "radar", "history", "rivers", "outages", "tides", "pollen"] as const;
const SLICES = [...CRITICAL, ...AUXILIARY] as const;
export type Slice = (typeof SLICES)[number];
export type AuxSlice = (typeof AUXILIARY)[number];

/** Past this age, a kept auxiliary value confesses "· old data" in its card header. */
export const STALE_AFTER_MS = 60 * 60 * 1000;
/** WeatherService's cadence; a hiccuped pass pulls the next probe to 60–90 s. */
const REFRESH_MS = 10 * 60 * 1000;

// App-wide scheduling (the store is a singleton, like the mobile service).
let autoTimer: number | null = null;
let auxTimer: number | null = null;
const clearScheduled = () => {
  if (autoTimer !== null) { window.clearTimeout(autoTimer); autoTimer = null; }
  if (auxTimer !== null) { window.clearTimeout(auxTimer); auxTimer = null; }
};
const emptyOkAt = (): Record<Slice, number | null> =>
  Object.fromEntries(SLICES.map((s) => [s, null])) as Record<Slice, number | null>;

interface WeatherState {
  loading: boolean;
  /** Only a nothing-at-all failure (see the tiers comment); partial hiccups stay quiet. */
  error: string | null;
  /** Endpoints the latest pass (or re-attempt) came back without. */
  failedSlices: Slice[];
  /** Epoch ms of each slice's last successful fetch; null = never (or another place's data). */
  lastOkAt: Record<Slice, number | null>;
  /** Epoch ms of the last successful mainline refresh, for "Updated …" and the auto cadence. */
  fetchedAt: number | null;
  /** "lat,lon" the in-flight refresh was asked for, and the last one that completed. Switching
   * places mid-load must not drop the new request or paint the old place's numbers (the
   * requestKey guards play the role of an AbortController for these plain JSON fetches). */
  requestKey: string | null;
  lastKey: string | null;
  place: PlaceInfo | null;
  current: Current | null;
  forecast: ForecastResponse | null;
  alerts: WeatherAlertItem[];
  /** Which feed the kept alerts came from (AlertsResponse.source; absent = "nws"). */
  alertsSource: "nws" | "iem";
  nowcast: Nowcast | null;
  air: AirResponse | null;
  aurora: AuroraResponse | null;
  radar: RadarFrames | null;
  meta: Meta | null;
  history: HistoryResponse | null;
  rivers: RiversResponse | null;
  /** Utility outage counts for the storm card's live row; null = the feed wasn't available. */
  outages: OutageResponse | null;
  tides: TidesResponse | null;
  pollen: PollenResponse | null;
  railTemps: Record<string, RailTemp>;
  refresh: (lat: number, lon: number) => Promise<void>;
  /** Arm the next automatic refresh (10 min normally, 60–90 s after a failed pass). */
  scheduleNext: () => void;
  /** The one silent re-attempt of the auxiliary tier (keyed: never for a superseded place). */
  refreshAux: (key: string) => Promise<void>;
  /** Frames age on a 5-minute tick, so the Radar page can re-pull just these. */
  refreshRadar: () => Promise<void>;
  /** One /api/current per saved place, called after the main refresh settles (rail mini temps). */
  refreshRailTemps: () => Promise<void>;
}

export const useWeather = create<WeatherState>()((set, get) => ({
  loading: false,
  error: null,
  failedSlices: [],
  lastOkAt: emptyOkAt(),
  fetchedAt: null,
  requestKey: null,
  lastKey: null,
  place: null,
  current: null,
  forecast: null,
  alerts: [],
  alertsSource: "nws",
  nowcast: null,
  air: null,
  aurora: null,
  radar: null,
  meta: null,
  history: null,
  rivers: null,
  outages: null,
  tides: null,
  pollen: null,
  railTemps: {},

  /** Arm the next automatic refresh: 10 minutes normally, 60–90 s (randomized) after a hiccup. */
  scheduleNext: () => {
    if (autoTimer !== null) window.clearTimeout(autoTimer);
    const st = get();
    const probe = st.error !== null || st.failedSlices.length > 0;
    const delay = probe ? 60_000 + Math.random() * 30_000 : REFRESH_MS;
    autoTimer = window.setTimeout(() => {
      autoTimer = null;
      const p = activePlace(useSettings.getState());
      if (p) void get().refresh(p.lat, p.lon);
    }, delay);
  },

  refresh: async (lat, lon) => {
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (get().loading && get().requestKey === key) return; // duplicate of the running request
    // A fresh request owns the schedule: cancel any pending auto-refresh and auxiliary retry.
    clearScheduled();
    set({ loading: true, requestKey: key });
    // The outage feed is keyed by town, so it waits for THIS place's reverse-geocode answer:
    // on a place switch get().place is still the previous place, whose town would be wrong.
    // If /api/place fails, only a same-place refresh may reuse the town already on screen.
    const placeReq = api.place(lat, lon);
    const sameTown = get().lastKey === key ? get().place?.city ?? null : null;
    const outagesReq = placeReq.then(
      (info) => api.outages(lat, lon, info.city ?? null),
      () => api.outages(lat, lon, sameTown),
    );
    const results = await Promise.allSettled([
      placeReq, api.current(lat, lon), api.forecast(lat, lon), api.alerts(lat, lon),
      api.nowcast(lat, lon), api.air(lat, lon), api.aurora(), api.radarTimes(),
      api.history(lat, lon), api.rivers(lat, lon), outagesReq, api.tides(lat, lon), api.pollen(lat, lon),
    ]);
    if (get().requestKey !== key) return; // someone switched places mid-flight; theirs wins
    const prev = get();
    const failed = (r: PromiseSettledResult<unknown>) => r.status === "rejected";
    // The core view is what Today shows: current or forecast arriving means the screen is alive.
    const coreOk = !failed(results[1]) || !failed(results[2]);
    // Mobile MessageCard keeps the snapshot and adds "Showing the last saved data." — same place,
    // same right; a different place must never inherit the old place's numbers.
    const keep = prev.lastKey === key;
    const nowMs = Date.now();
    const lastOkAt = { ...prev.lastOkAt };
    for (let i = 0; i < SLICES.length; i++) {
      lastOkAt[SLICES[i]] = failed(results[i]) ? (keep ? prev.lastOkAt[SLICES[i]] : null) : nowMs;
    }
    const slice = <T,>(i: number, before: T | null): T | null =>
      results[i].status === "fulfilled" ? (results[i] as PromiseFulfilledResult<T>).value : (keep ? before : null);
    const critFailure = [0, 1, 2, 3].map((i) => (failed(results[i]) ? (results[i] as PromiseRejectedResult).reason : null)).find(Boolean);
    set({
      loading: false,
      // The page-level message only when there is nothing to show and nothing arrived.
      error: !coreOk && !keep ? String(critFailure instanceof Error ? critFailure.message : "The weather service didn't answer.") : null,
      failedSlices: SLICES.filter((_, i) => failed(results[i])),
      lastOkAt,
      // "Updated …" stays honest: it tracks the mainline, not the glance feeds.
      fetchedAt: coreOk ? nowMs : prev.fetchedAt,
      lastKey: coreOk || keep ? key : prev.lastKey,
      place: slice(0, prev.place),
      current: slice(1, prev.current),
      forecast: slice(2, prev.forecast),
      // A failed alerts check keeps this place's last answer (the Alerts page labels it "last
      // checked …" via lastOkAt.alerts); another place's alerts are never carried over.
      alerts: results[3].status === "fulfilled" ? (results[3] as PromiseFulfilledResult<AlertsResponse>).value.alerts : keep ? prev.alerts : [],
      alertsSource: results[3].status === "fulfilled"
        ? ((results[3] as PromiseFulfilledResult<AlertsResponse>).value.source === "iem" ? "iem" : "nws")
        : keep ? prev.alertsSource : "nws",
      nowcast: slice(4, prev.nowcast),
      air: slice(5, prev.air),
      aurora: slice(6, prev.aurora),
      radar: slice(7, prev.radar),
      history: slice(8, prev.history),
      rivers: slice(9, prev.rivers),
      outages: slice(10, prev.outages),
      tides: slice(11, prev.tides),
      pollen: slice(12, prev.pollen),
    });
    if (get().meta === null) {
      void api.meta().then((meta) => set({ meta })).catch(() => { /* the footer just won't show a version */ });
    }
    // The auxiliary tier retries itself once, quietly, a few seconds later with a little jitter.
    if (keep && get().failedSlices.some((n) => (AUXILIARY as readonly string[]).includes(n))) {
      auxTimer = window.setTimeout(() => { auxTimer = null; void get().refreshAux(key); }, 5_000 + Math.random() * 3_000);
    }
    get().scheduleNext();
  },

  refreshAux: async (key) => {
    // Never merge a late auxiliary answer into a different place's screen.
    if (get().requestKey !== key || get().lastKey !== key) return;
    const [lat, lon] = key.split(",").map(Number);
    const results = await Promise.allSettled([
      api.nowcast(lat, lon), api.air(lat, lon), api.aurora(), api.radarTimes(),
      api.history(lat, lon), api.rivers(lat, lon), api.outages(lat, lon, get().place?.city ?? null), api.tides(lat, lon), api.pollen(lat, lon),
    ]);
    if (get().requestKey !== key || get().lastKey !== key) return; // superseded mid-flight
    const nowMs = Date.now();
    const patch: Partial<WeatherState> = {};
    const lastOkAt = { ...get().lastOkAt };
    const stillFailed = get().failedSlices.filter((n) => !(AUXILIARY as readonly string[]).includes(n));
    AUXILIARY.forEach((name, i) => {
      const r = results[i];
      if (r.status === "fulfilled") {
        lastOkAt[name] = nowMs;
        if (name === "radar") patch.radar = r.value as RadarFrames;
        else (patch as Record<string, unknown>)[name] = r.value;
      } else {
        stillFailed.push(name);
      }
    });
    set({ ...patch, lastOkAt, failedSlices: stillFailed });
  },

  refreshRadar: async () => {
    const radar = await api.radarTimes().then((r) => r).catch(() => null);
    if (radar) set({ radar, lastOkAt: { ...get().lastOkAt, radar: Date.now() } });
    else if (!get().failedSlices.includes("radar")) set({ failedSlices: [...get().failedSlices, "radar"] });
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

/** The amber top-bar pill: some endpoint hiccuped, but the screen itself is fine. */
export function useDegraded(): boolean {
  const failed = useWeather((s) => s.failedSlices.length);
  const error = useWeather((s) => s.error);
  return failed > 0 && error === null;
}

/** True once the auxiliary slice's last good fetch is older than an hour (the "· old data" note). */
export function useAuxStale(slice: AuxSlice): boolean {
  const at = useWeather((s) => s.lastOkAt[slice]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return at != null && now - at > STALE_AFTER_MS;
}
