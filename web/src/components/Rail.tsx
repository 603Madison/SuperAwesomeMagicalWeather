import { NavLink } from "react-router-dom";
import { CalendarDays, CloudSun, MapPin, PanelLeftClose, PanelLeftOpen, Plus, Radar as RadarIcon, Settings, TriangleAlert } from "lucide-react";
import { sortedPlaces, useSettings, useWeather } from "../lib/state";
import type { Formatter } from "../lib/units";

/** The rail's routes; 1–4 are the keyboard shortcuts listed in Settings. */
const RAIL_LINKS = [
  { to: "/today", label: "Today", icon: CloudSun },
  { to: "/radar", label: "Radar", icon: RadarIcon },
  { to: "/outlook", label: "Outlook", icon: CalendarDays },
  { to: "/alerts", label: "Alerts", icon: TriangleAlert },
];

/** "Athens, GA" → name + region, the two-line place card of the rail. */
export function splitNickname(nickname: string): { name: string; region: string } {
  const i = nickname.lastIndexOf(", ");
  if (i < 0) return { name: nickname, region: "" };
  return { name: nickname.slice(0, i), region: nickname.slice(i + 2) };
}

/**
 * The fixed left rail: brand, routes, and the place switcher — the web's answer to the mobile
 * top-bar dropdown (which belongs on a phone, not a laptop screen). Collapsed, it keeps icons
 * and the brand mark. Below 760px CSS turns it into the top strip.
 */
export function Rail({ onSearch, f }: { onSearch: () => void; f: Formatter }) {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const setActive = useSettings((s) => s.setActive);
  const collapsed = useSettings((s) => s.railCollapsed);
  const setCollapsed = useSettings((s) => s.setRailCollapsed);
  const alertCount = useWeather((s) => s.alerts.length);
  const railTemps = useWeather((s) => s.railTemps);
  const list = sortedPlaces(places);

  return (
    <aside className={`rail ${collapsed ? "collapsed" : ""}`} aria-label="Main navigation">
      <div className="rail-brand">
        <span className="rail-logo"><CloudSun size={22} aria-hidden="true" /></span>
        <span className="rail-title">SuperAwesome<wbr />MagicalWeather</span>
        <button
          type="button"
          className="icon-button rail-collapse"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      <nav className="rail-links" aria-label="Sections">
        {RAIL_LINKS.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `rail-link ${isActive ? "active" : ""}`} title={label}>
            <span className="rail-link-icon">
              <Icon size={19} aria-hidden="true" />
              {label === "Alerts" && alertCount > 0 && <span className="badge">{alertCount}</span>}
            </span>
            <span className="rail-label">{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="rail-places">
        <p className="rail-places-label">Places</p>
        <ul>
          {list.map((p) => {
            const { name, region } = splitNickname(p.nickname);
            const isActive = p.nickname === (active ?? list[0]?.nickname);
            const temp = railTemps[p.nickname]?.tempC;
            return (
              <li key={p.nickname}>
                <button
                  type="button"
                  className={`place-item ${isActive ? "active" : ""}`}
                  onClick={() => setActive(p.nickname)}
                  title={p.nickname}
                >
                  <MapPin size={15} aria-hidden="true" className="place-pin" />
                  <span className="place-text">
                    <span className="place-name">{name}</span>
                    {region && <span className="place-region">{region}</span>}
                  </span>
                  {temp != null && <span className="place-temp">{f.temperature(temp)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" className="rail-add" onClick={onSearch} title="Search places (Ctrl/⌘ K)">
          <Plus size={15} aria-hidden="true" />
          <span className="rail-label">Search places</span>
          <kbd className="rail-kbd">⌘K</kbd>
        </button>
      </div>

      <div className="rail-foot">
        <NavLink to="/places" className={({ isActive }) => `rail-link ${isActive ? "active" : ""}`} title="Manage places">
          <span className="rail-link-icon"><MapPin size={17} aria-hidden="true" /></span>
          <span className="rail-label">Manage places</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `rail-link ${isActive ? "active" : ""}`} title="Settings">
          <span className="rail-link-icon"><Settings size={17} aria-hidden="true" /></span>
          <span className="rail-label">Settings</span>
        </NavLink>
      </div>
    </aside>
  );
}
