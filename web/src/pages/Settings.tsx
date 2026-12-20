import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { CloudSun, MapPin, MonitorSmartphone, Moon, Sun } from "lucide-react";
import { sortedPlaces, useIsDark, useSettings, useWeather } from "../lib/state";
import { PALETTES, type ThemeMode } from "../lib/theme";
import { WeatherCard } from "../components/WeatherCard";

/**
 * Settings as a desktop panel: units, theme, the default place, the keyboard shortcuts this
 * workspace adds, and provenance. No accounts — everything lives in localStorage, and the server
 * keeps nothing personal (docs/server-api.md, "No accounts, no sessions").
 */
export function Settings() {
  const units = useSettings((s) => s.units);
  const setUnits = useSettings((s) => s.setUnits);
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const boldText = useSettings((s) => s.boldText);
  const setBoldText = useSettings((s) => s.setBoldText);
  const palette = useSettings((s) => s.palette);
  const setPalette = useSettings((s) => s.setPalette);
  const dark = useIsDark();
  const active = useSettings((s) => s.active);
  const places = useSettings((s) => s.places);
  const setActive = useSettings((s) => s.setActive);
  const railCollapsed = useSettings((s) => s.railCollapsed);
  const setRailCollapsed = useSettings((s) => s.setRailCollapsed);
  const meta = useWeather((s) => s.meta);
  const list = sortedPlaces(places);

  return (
    <div className="stack panel-page">
      <WeatherCard title="Units">
        <div className="chip-row" role="group" aria-label="Units">
          <button type="button" className={`filter-chip ${units === "us" ? "selected" : ""}`} aria-pressed={units === "us"} onClick={() => setUnits("us")}>
            °F, mph, in
          </button>
          <button type="button" className={`filter-chip ${units === "metric" ? "selected" : ""}`} aria-pressed={units === "metric"} onClick={() => setUnits("metric")}>
            °C, km/h, mm
          </button>
        </div>
        <p className="fineprint muted">Stored data is always metric; this only changes how numbers are shown. The top bar toggles the same setting.</p>
      </WeatherCard>

      <WeatherCard title="Appearance">
        <div className="chip-row" role="group" aria-label="Theme">
          {(
            [
              ["system", <MonitorSmartphone size={15} aria-hidden="true" key="s" />, "System"],
              ["light", <Sun size={15} aria-hidden="true" key="l" />, "Light"],
              ["dark", <Moon size={15} aria-hidden="true" key="d" />, "Dark"],
            ] as [ThemeMode, ReactNode, string][]
          ).map(([mode, icon, label]) => (
            <button key={mode} type="button" className={`filter-chip ${theme === mode ? "selected" : ""}`} aria-pressed={theme === mode} onClick={() => setTheme(mode)}>
              {icon} {label}
            </button>
          ))}
        </div>
        <p className="fineprint muted">The sky gradient behind the cards follows the current conditions, day or night.</p>
        <p className="row">
          <label className="switch-label">
            <input type="checkbox" checked={boldText} onChange={(e) => setBoldText(e.target.checked)} />
            <span>Bold text</span>
          </label>
        </p>
        <p className="row">
          <label className="switch-label">
            <input type="checkbox" checked={railCollapsed} onChange={(e) => setRailCollapsed(e.target.checked)} />
            <span>Collapse the sidebar</span>
          </label>
        </p>
      </WeatherCard>

      <WeatherCard title="Theme color">
        <div className="theme-picker" role="group" aria-label="Theme color">
          {PALETTES.map((p) => {
            const swatch = dark ? p.dark : p.light;
            return (
              <button
                key={p.id}
                type="button"
                className={`theme-choice ${palette === p.id ? "is-selected" : ""}`}
                aria-pressed={palette === p.id}
                onClick={() => setPalette(p.id)}
              >
                <span
                  className="theme-swatch"
                  aria-hidden="true"
                  style={{ background: `linear-gradient(135deg, ${swatch[0]} 0 50%, ${swatch[1]} 50% 100%)` }}
                />
                {p.name}
              </button>
            );
          })}
        </div>
        <p className="fineprint muted">The same themes as the other SuperAwesomeMagical apps. Brand is the app's own blue.</p>
      </WeatherCard>

      <WeatherCard title="Default place">
        {list.length === 0 ? (
          <p className="muted">No saved places yet — add one with ⌘K or the sidebar.</p>
        ) : (
          <div className="chip-row" role="group" aria-label="Default place">
            {list.map((p) => (
              <button key={p.nickname} type="button" className={`filter-chip ${active === p.nickname ? "selected" : ""}`} aria-pressed={active === p.nickname} onClick={() => setActive(p.nickname)}>
                <MapPin size={15} aria-hidden="true" /> {p.nickname}
              </button>
            ))}
          </div>
        )}
        <NavLink to="/places" className="text-button">
          Manage places…
        </NavLink>
      </WeatherCard>

      <WeatherCard title="Keyboard shortcuts">
        <ul className="shortcut-list">
          <li><kbd>⌘/Ctrl K</kbd><span>Search places, or switch to a saved one</span></li>
          <li><kbd>R</kbd><span>Refresh the weather</span></li>
          <li><kbd>1 · 2 · 3 · 4</kbd><span>Today, Radar, Outlook, Alerts</span></li>
          <li><kbd>Space</kbd><span>Radar: play or pause the loop</span></li>
          <li><kbd>← · →</kbd><span>Radar: step one frame back or forward</span></li>
          <li><kbd>Esc</kbd><span>Close the search overlay</span></li>
        </ul>
      </WeatherCard>

      <WeatherCard title="About">
        <p className="row">
          <CloudSun size={16} aria-hidden="true" /> SuperAwesomeMagicalWeather{meta ? ` v${meta.version}` : ""}
        </p>
        <p className="muted">
          No accounts — everything stays in this browser. Weather comes from the National Weather
          Service, NOAA ACIS, USGS, NOAA CO-OPS, Open-Meteo, NOAA SWPC and IEM radar; optional API
          keys (including the pollen key) live on the server only.
        </p>
      </WeatherCard>
    </div>
  );
}
