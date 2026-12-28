import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarDays, Home, Radar as RadarIcon, TriangleAlert } from "lucide-react";
import { activePlace, useIsDark, useSettings, useWeather } from "./lib/state";
import { locateBrowser, placeNickname } from "./lib/locate";
import { applyBackdrop, applyPalette, hasWarningLevel, skyGradient, themeHero, warningGradient, type ThemeWeather } from "./lib/theme";
import { Formatter } from "./lib/units";
import type { Condition } from "./lib/types";
import { Rail } from "./components/Rail";
import { TopBar } from "./components/TopBar";
import { PlacePalette } from "./components/PlacePalette";
import { Today } from "./pages/Today";
import { Outlook } from "./pages/Outlook";
import { Alerts } from "./pages/Alerts";
import { Places } from "./pages/Places";
import { Settings } from "./pages/Settings";

// Leaflet and the radar layers only load when the Radar tab opens (their own chunk).
const Radar = lazy(() => import("./pages/Radar").then((m) => ({ default: m.Radar })));

/** The four tabs; 1–4 are the app-wide keyboard shortcuts (also listed in Settings). */
const TABS = [
  { to: "/today", label: "Today", icon: Home },
  { to: "/radar", label: "Radar", icon: RadarIcon },
  { to: "/outlook", label: "Outlook", icon: CalendarDays },
  { to: "/alerts", label: "Alerts", icon: TriangleAlert },
];

export function App() {
  return (
    <BrowserRouter>
      <Root />
    </BrowserRouter>
  );
}

/** "/" is Today, with the query intact so deep links (…?lat=&lon=&name=) keep working. */
function TodayRedirect() {
  const location = useLocation();
  return <Navigate to={{ pathname: "/today", search: location.search }} replace />;
}

function Root() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const railCollapsed = useSettings((s) => s.railCollapsed);
  const units = useSettings((s) => s.units);
  const current = useWeather((s) => s.current);
  const forecast = useWeather((s) => s.forecast);
  const alerts = useWeather((s) => s.alerts);
  const refresh = useWeather((s) => s.refresh);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const dark = useIsDark();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [palette, setPalette] = useState(false);
  const warning = hasWarningLevel(alerts);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const f = useMemo(() => new Formatter(units), [units]);

  const boldText = useSettings((s) => s.boldText);
  const themePalette = useSettings((s) => s.palette);

  // What the dynamic themes (live-sky, temperature) react to: the current condition + day/night +
  // temperature, the same ThemeWeather the phone hands NorthvaneTheme.
  const condition: Condition = current?.condition ?? forecast?.daily[0]?.day?.condition ?? "unknown";
  const isDay = current?.isNight != null ? !current.isNight : new Date().getHours() >= 6 && new Date().getHours() < 20;
  const weather = useMemo<ThemeWeather>(
    () => ({ condition, isDay, temperatureC: current?.temperatureC ?? null }),
    [condition, isDay, current?.temperatureC],
  );

  useEffect(() => applyPalette(dark, warning, boldText, themePalette, weather), [dark, warning, boldText, themePalette, weather]);

  // The full-screen sky: transparent scaffold over the condition gradient, like the mobile Backdrop.
  // App themes that define a hero (every static except brand, plus the two dynamic ones) override
  // the condition sky the way Themes.kt palettes carry their own hero gradient.
  useEffect(() => {
    const [top, bottom] = warning ? warningGradient(dark) : themeHero(themePalette, dark, weather) ?? skyGradient(condition, isDay, dark);
    applyBackdrop(top, bottom);
  }, [condition, isDay, dark, warning, themePalette, weather]);

  // Deep links: ?lat=&lon=&name= is honored once on load — switch to the matching saved place,
  // or add the shared one so it behaves like a place of its own (shareable URLs).
  const linkedRef = useRef(false);
  const hadDeepLink = useRef(
    params.get("lat") != null && params.get("lon") != null
    && Number.isFinite(Number(params.get("lat"))) && Number.isFinite(Number(params.get("lon"))),
  );
  useEffect(() => {
    if (linkedRef.current) return;
    linkedRef.current = true;
    // Number(null) is 0: an absent param must not become Null Island (0,0).
    if (!hadDeepLink.current) return;
    const lat = Number(params.get("lat"));
    const lon = Number(params.get("lon"));
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const st = useSettings.getState();
    const k = Math.cos((lat * Math.PI) / 180);
    const match = st.places.find((p) => Math.hypot(p.lat - lat, (p.lon - lon) * k) < 0.01);
    if (match) {
      if (st.active !== match.nickname) st.setActive(match.nickname);
    } else {
      st.addPlace({ nickname: params.get("name")?.trim() || `${lat.toFixed(2)}, ${lon.toFixed(2)}`, lat, lon });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // First visit, mobile's launch behavior: ask the browser where we are and save that as the
  // place (its permission prompt is the ask). Declining or an unsupported browser leaves the
  // Today onboarding panel in place as the fallback.
  const geoTried = useRef(false);
  useEffect(() => {
    if (geoTried.current) return;
    geoTried.current = true;
    if (hadDeepLink.current || useSettings.getState().places.length > 0) return;
    void locateBrowser()
      .then((r) => {
        const st = useSettings.getState();
        if (st.places.length === 0) st.addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon });
      })
      .catch(() => { /* the browser said no (or couldn't): onboarding takes over */ });
  }, []);

  // Keep the URL in sync with the active place so any view is shareable.
  useEffect(() => {    if (!home) return;
    const next = { lat: home.lat.toFixed(4), lon: home.lon.toFixed(4), name: home.nickname };
    if (params.get("lat") === next.lat && params.get("lon") === next.lon && params.get("name") === next.name) return;
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home?.nickname, home?.lat, home?.lon]);

  // Load on place change; from there the store keeps itself fresh (useWeather.scheduleNext —
  // 10 minutes normally, a 60–90 s probe after any endpoint hiccup).
  const placeKey = home ? `${home.nickname}|${home.lat}|${home.lon}` : "";
  const loading = useWeather((s) => s.loading);
  useEffect(() => {
    if (!home || loading) return;
    const key = `${home.lat.toFixed(4)},${home.lon.toFixed(4)}`;
    if (useWeather.getState().lastKey === key) return;
    void refresh(home.lat, home.lon);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeKey, loading]);

  // Rail mini temperatures are fetched lazily, once the main bundle of work settles.
  useEffect(() => {
    if (fetchedAt == null) return;
    void useWeather.getState().refreshRailTemps();
  }, [fetchedAt]);

  // Tab title: "68° Mostly Clear · Athens, GA".
  useEffect(() => {
    // "unknown" never reads as a condition (the phone's fallback is an em dash) — keep the tab honest.
    const raw = current?.text ?? (current?.condition && current.condition !== "unknown" ? current.condition.replace(/_/g, " ") : null);
    const text = raw === "Unknown" || current?.condition === "unknown" ? null : raw;
    const name = home?.nickname ?? "";
    document.title = current?.temperatureC != null && text
      ? `${f.temperature(current.temperatureC)} ${text.charAt(0).toUpperCase() + text.slice(1)}${name ? ` · ${name}` : ""}`
      : name ? `${name} · SuperAwesomeMagicalWeather` : "SuperAwesomeMagicalWeather — Weather";
  }, [current, home, f]);

  // App-wide shortcuts (Radar adds its own; typing and modifier chords never trigger).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") { setPalette(false); return; }
      if (palette) return;
      if (e.key === "r" || e.key === "R") {
        const p = activePlace(useSettings.getState());
        if (p) void refresh(p.lat, p.lon);
      } else if (["1", "2", "3", "4"].includes(e.key)) {
        navigate(TABS[Number(e.key) - 1].to);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [palette, navigate, refresh]);

  const isRadar = location.pathname === "/radar";
  return (
    <div className={`shell ${railCollapsed ? "rail-collapsed" : ""}`}>
      <div className="backdrop" aria-hidden="true" />
      <Rail onSearch={() => setPalette(true)} f={f} />
      <div className="frame">
        <TopBar onToggleRail={() => useSettings.getState().setRailCollapsed(!railCollapsed)} />
        <main className={`content ${isRadar ? "content-fill" : ""}`} aria-live="polite">
          <Routes>
            <Route path="/" element={<TodayRedirect />} />
            <Route path="/today" element={<Today onSearch={() => setPalette(true)} />} />
            <Route path="/radar" element={<Suspense fallback={<p className="muted pad">Loading radar…</p>}><Radar /></Suspense>} />
            <Route path="/outlook" element={<Outlook />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/places" element={<Places />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/today" replace />} />
          </Routes>
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Main">
        {TABS.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `tab ${isActive ? "on" : ""}`}>
            <span className="tab-inner">
              <span className="tab-icon">
                {label === "Alerts" && alerts.length > 0 && <span className="badge">{alerts.length}</span>}
                <Icon size={21} />
              </span>
              {label}
            </span>
          </NavLink>
        ))}
      </nav>
      {palette && <PlacePalette onClose={() => setPalette(false)} />}
    </div>
  );
}
