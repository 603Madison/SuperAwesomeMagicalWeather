import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Bell, BellOff, CloudSun, Download, MapPin, MonitorSmartphone, Moon, Smartphone, Sun } from "lucide-react";
import { activePlace, sortedPlaces, useIsDark, useSettings, useWeather } from "../lib/state";
import { APP_PALETTES, PALETTES, type ThemeMode } from "../lib/theme";
import { HEAT_TYPES } from "../lib/hazards";
import {
  currentSubscription, getPrefs, permissionState, pushSupported, sendTestNotification, subscribePlace,
  syncPrefs, unsubscribe, type NotifyPrefs,
} from "../lib/push";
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
  const heating = useSettings((s) => s.heating);
  const setHeating = useSettings((s) => s.setHeating);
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
        <p className="theme-group-label">App themes</p>
        <div className="theme-picker" role="group" aria-label="App themes">
          {APP_PALETTES.map((p) => {
            const swatch = dark ? p.dark : p.light;
            return (
              <button
                key={p.id}
                type="button"
                className={`theme-choice ${palette === p.id ? "is-selected" : ""}`}
                aria-pressed={palette === p.id}
                title={p.description}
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
        <p className="theme-group-label">Web family</p>
        <div className="theme-picker" role="group" aria-label="Web family palettes">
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
        <p className="fineprint muted">
          The phone app's own themes, on the web: the row above mirrors the app's Settings › Theme
          color (Brand is the app's own blue; Live sky and Temperature follow the current weather).
          Below are the palettes shared with the other SuperAwesomeMagical apps.
        </p>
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

      <WeatherCard title="Home heating">
        <div className="chip-row" role="group" aria-label="Home heating">
          {HEAT_TYPES.map((h) => {
            const on = heating.includes(h.id);
            return (
              <button
                key={h.id}
                type="button"
                className={`filter-chip ${on ? "selected" : ""}`}
                aria-pressed={on}
                onClick={() => setHeating(on ? heating.filter((id) => id !== h.id) : [...heating, h.id])}
                title={h.needsPower ? "Needs electricity to run" : "Works without power"}
              >
                {h.short}{h.needsPower ? "" : " ✦"}
              </button>
            );
          })}
        </div>
        <p className="fineprint muted">
          Tells the outage and pipe prep what actually keeps your house warm — “Your heat pump
          won’t run without power…”. ✦ marks the systems that work through an outage.
        </p>
      </WeatherCard>

      <NotificationsCard />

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
        <div className="app-links">
          <p className="app-links-lead">Prefer an app on your phone?</p>
          <ul>
            <li>
              <a href="https://fdroid.link/#https://603madison.github.io/SuperAwesomeMagicalWeather/repo?fingerprint=959FA8D3634E3CF7409BA1D5BD1C438FD68B9FC169C47E429E16800FD076DBBF"
                target="_blank" rel="noopener noreferrer">
                <Smartphone size={14} aria-hidden="true" /> Get updates through F-Droid
              </a>
              <span className="fineprint muted">
                One-tap add of <code>https://603madison.github.io/SuperAwesomeMagicalWeather/repo</code>,
                fingerprint <code>959FA8D3634E3CF7409BA1D5BD1C438FD68B9FC169C47E429E16800FD076DBBF</code> —
                the same signed APKs as the GitHub releases, so you can switch between the two.
              </span>
            </li>
            <li>
              <a href="https://github.com/603Madison/SuperAwesomeMagicalWeather/releases/latest"
                target="_blank" rel="noopener noreferrer">
                <Download size={14} aria-hidden="true" /> Download the APK
              </a>
              <span className="fineprint muted">The latest release, straight from GitHub.</span>
            </li>
          </ul>
        </div>
      </WeatherCard>
    </div>
  );
}

/**
 * Settings › Notifications. Opt-in web push for the ACTIVE saved place, per the contract's
 * /api/notify endpoints. Two honest degradations (the brief): without a secure context or push
 * support the card is a plain explanation with no controls, and a denied browser permission
 * shows the explanation plus the fix — never buttons that can only fail.
 */
function NotificationsCard() {
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const home = activePlace({ places, active });
  const [permission, setPermission] = useState(permissionState());
  const [subscribed, setSubscribed] = useState(() => currentSubscription()?.nickname === home?.nickname);
  const [prefs, setPrefs] = useState<NotifyPrefs>(() => (home ? getPrefs(home.nickname) : { ...getPrefs("") }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<string | null>(null);

  // Re-read which place this browser watches when the active place changes.
  useEffect(() => {
    setSubscribed(currentSubscription()?.nickname === home?.nickname);
    if (home) setPrefs(getPrefs(home.nickname));
  }, [home?.nickname]);

  const supported = pushSupported();
  if (!supported || permission === "denied" || !home) {
    return (
      <WeatherCard title="Notifications">
        <div className="info-card">
          <BellOff size={18} aria-hidden="true" className="muted" />
          {!home
            ? <p className="muted">Add a saved place first — notifications follow the place you watch.</p>
            : permission === "denied"
              ? <p className="muted">Notifications are blocked for this site in your browser settings. Unblocking them (site settings → Notifications) brings this section back.</p>
              : <p className="muted">Your browser can't deliver push notifications here. The site needs HTTPS or localhost (a browser rule), and a browser with notification support.</p>}
        </div>
      </WeatherCard>
    );
  }

  const toggle = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    if (!on) {
      await unsubscribe();
      setSubscribed(false);
      setBusy(false);
      return;
    }
    const r = await subscribePlace(home, prefs);
    setSubscribed(r.ok);
    setPermission(permissionState());
    if (!r.ok) setError(r.error ?? "Couldn't turn notifications on.");
    setBusy(false);
  };

  const patch = (next: Partial<NotifyPrefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    if (subscribed) void syncPrefs(home, merged);
  };

  const categories: [keyof NotifyPrefs, string][] = [
    ["warning", "Warnings"], ["watch", "Watches"], ["advisory", "Advisories"], ["statement", "Statements"],
  ];

  return (
    <WeatherCard title="Notifications">
      <p className="row">
        <label className="switch-label">
          <input
            type="checkbox"
            checked={subscribed}
            disabled={busy}
            onChange={(e) => void toggle(e.target.checked)}
          />
          <span>{subscribed ? `Watching ${home.nickname}` : `Get notifications for ${home.nickname}`}</span>
        </label>
      </p>
      <p className="fineprint muted">
        NWS alerts and rain heads-ups arrive even with the page closed — the server pokes this
        browser and the app reads fresh data at that moment. One browser watches one place:
        enabling another place moves the subscription there (each place keeps its own picks).
      </p>
      <p className="fineprint muted">
        Needs HTTPS or localhost — a browser rule. Your server keeps only the push endpoint, the
        watched place, these picks and a read token; nothing personal, nothing else
        (docs: the one stored exception).
      </p>
      {subscribed && (
        <>
          <div className="chip-row" role="group" aria-label="Alert categories">
            {categories.map(([key, label]) => (
              <button key={key} type="button" className={`filter-chip ${prefs[key] ? "selected" : ""}`} aria-pressed={prefs[key]} onClick={() => patch({ [key]: !prefs[key] })}>
                {label}
              </button>
            ))}
          </div>
          <div className="chip-row" role="group" aria-label="Other notifications">
            <button type="button" className={`filter-chip ${prefs.rainSoon ? "selected" : ""}`} aria-pressed={prefs.rainSoon} onClick={() => patch({ rainSoon: !prefs.rainSoon })}>
              <CloudSun size={14} aria-hidden="true" /> Rain soon
            </button>
            <button type="button" className={`filter-chip ${prefs.tonight ? "selected" : ""}`} aria-pressed={prefs.tonight} onClick={() => patch({ tonight: !prefs.tonight })}>
              <Bell size={14} aria-hidden="true" /> Tonight summary
            </button>
          </div>
          <p className="fineprint muted">
            Defaults follow the server contract: warnings and watches on; advisories, statements and
            the tonight summary off; rain heads-ups on.
          </p>
          <button
            type="button"
            className="secondary-button test-note-button"
            disabled={busy}
            onClick={async () => {
              setTestNote("Sending…");
              const r = await sendTestNotification(home);
              setTestNote(
                r.mode === "server" ? "Sent through your server — it should pop up within a few seconds, the same way a warning would."
                  : r.mode === "local" ? "Your server doesn't offer a server-side test yet, so this one was drawn by the browser: it proves the permission, not the full delivery path."
                    : r.message,
              );
            }}
          >
            <Bell size={15} aria-hidden="true" /> Send a test notification
          </button>
          <p className="fineprint muted" role="status">
            {testNote ?? "The test travels the real path: your server queues it, pokes this browser, and the background worker fetches and shows it."}
          </p>
        </>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </WeatherCard>
  );
}
