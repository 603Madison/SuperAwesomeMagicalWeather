import { useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { CalendarDays, Check, ChevronDown, Home, MapPin, Radar as RadarIcon, RefreshCw, Settings as SettingsIcon, TriangleAlert } from "lucide-react";
import { activePlace, sortedPlaces, useIsDark, useSettings, useWeather } from "./lib/state";
import { applyBackdrop, applyPalette, hasWarningLevel, skyGradient, warningGradient } from "./lib/theme";
import type { Condition } from "./lib/types";
import { Today } from "./pages/Today";
import { Radar } from "./pages/Radar";
import { Outlook } from "./pages/Outlook";
import { Alerts } from "./pages/Alerts";
import { Places } from "./pages/Places";
import { Settings } from "./pages/Settings";

/** Mobile parity: shared/.../data/WeatherService.kt refreshes the full forecast every 10 minutes. */
const REFRESH_MS = 10 * 60 * 1000;

const TABS = [
  { to: "/", label: "Today", icon: Home },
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

function Root() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const current = useWeather((s) => s.current);
  const forecast = useWeather((s) => s.forecast);
  const alerts = useWeather((s) => s.alerts);
  const refresh = useWeather((s) => s.refresh);
  const dark = useIsDark();
  const location = useLocation();
  const warning = hasWarningLevel(alerts);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);

  useEffect(() => applyPalette(dark, warning), [dark, warning]);

  // The full-screen sky: transparent scaffold over the condition gradient, like the mobile Backdrop.
  useEffect(() => {
    const condition: Condition = current?.condition ?? forecast?.daily[0]?.day?.condition ?? "unknown";
    const hour = new Date().getHours();
    const isDay = current?.isNight != null ? !current.isNight : hour >= 6 && hour < 20;
    const [top, bottom] = warning ? warningGradient(dark) : skyGradient(condition, isDay, dark);
    applyBackdrop(top, bottom);
  }, [current, forecast, dark, warning]);

  // Load on place change, then keep it fresh on the mobile's 10-minute cadence.
  const placeKey = home ? `${home.nickname}|${home.lat}|${home.lon}` : "";
  useEffect(() => {
    if (!home) return;
    void refresh(home.lat, home.lon);
  }, [placeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!home) return;
    const timer = window.setInterval(() => {
      const p = activePlace(useSettings.getState());
      if (p) void refresh(p.lat, p.lon);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [placeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const isDetailPage = location.pathname === "/places" || location.pathname === "/settings";
  return (
    <div className="app">
      <div className="backdrop" aria-hidden="true" />
      <TopBar />
      <main className="content" aria-live="polite">
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/radar" element={<Radar />} />
          <Route path="/outlook" element={<Outlook />} />
          <Route path="/alerts" element={<Alerts />} />
          <Route path="/places" element={<Places />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Today />} />
        </Routes>
      </main>
      {/* Mirrors StratusRoot.kt: the NavigationBar shows on the four tabs, not on pushed pages. */}
      {!isDetailPage && (
        <nav className="bottom-nav" aria-label="Main">
          {TABS.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === "/"} className="tab">
              {({ isActive }) => (
                <span className="tab-inner" aria-current={isActive ? "page" : undefined}>
                  <span className="tab-icon">
                    {label === "Alerts" && alerts.length > 0 && <span className="badge">{alerts.length}</span>}
                    <Icon size={22} />
                  </span>
                  {label}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}

/** The top bar: location switcher (saved places) + refresh + gear, over the transparent scaffold. */
function TopBar() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const setActive = useSettings((s) => s.setActive);
  const loading = useWeather((s) => s.loading);
  const refresh = useWeather((s) => s.refresh);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const list = sortedPlaces(places);
  return (
    <header className="top-bar">
      <div className="location-switch" ref={menuRef}>
        <button
          type="button"
          className="location-button"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={list.length === 0}
          onClick={() => setOpen((v) => !v)}
        >
          <MapPin size={16} aria-hidden="true" />
          <span className="location-name">{home?.nickname ?? "Northvane"}</span>
          {list.length > 0 && <ChevronDown size={16} aria-label="Switch location" />}
        </button>
        {open && (
          <div className="menu" role="menu">
            {list.map((p) => (
              <button
                key={p.nickname}
                type="button"
                role="menuitemradio"
                aria-checked={p.nickname === home?.nickname}
                className="menu-item"
                onClick={() => { setActive(p.nickname); setOpen(false); }}
              >
                {p.nickname}
                {p.nickname === home?.nickname && <Check size={15} aria-label="Selected" />}
              </button>
            ))}
            <hr />
            <NavLink to="/places" className="menu-item" onClick={() => setOpen(false)}>
              Manage places…
            </NavLink>
          </div>
        )}
      </div>
      <div className="top-actions">
        {home && (
          <button
            type="button"
            className="icon-button"
            aria-label="Refresh weather"
            disabled={loading}
            onClick={() => void refresh(home.lat, home.lon)}
          >
            <RefreshCw size={18} className={loading ? "spin" : undefined} />
          </button>
        )}
        <NavLink to="/settings" className="icon-button" aria-label="Settings">
          <SettingsIcon size={18} />
        </NavLink>
      </div>
    </header>
  );
}
