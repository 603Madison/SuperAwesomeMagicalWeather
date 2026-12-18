import { useMemo, useState } from "react";
import { LocateFixed, RefreshCw } from "lucide-react";
import { activePlace, sortedPlaces, useIsDark, useSettings, useWeather } from "../lib/state";
import { hasWarningLevel } from "../lib/theme";
import { Formatter } from "../lib/units";
import { nowMinutesInZone } from "../lib/time";
import { nowcastHeadline, wearLine } from "../lib/headline";
import { locateBrowser, placeNickname } from "../lib/locate";
import type { GeoResult } from "../lib/types";
import { WeatherIcon } from "../components/WeatherIcon";
import { HeroCard } from "../components/HeroCard";
import { AlertBanner } from "../components/AlertBanner";
import { GlanceRow } from "../components/GlanceRow";
import { SunArc } from "../components/SunArc";
import { HourlyTable } from "../components/HourlyTable";
import { DailyCard } from "../components/DailyCard";
import { SourcesFooter } from "../components/SourcesFooter";
import { PlaceSearch } from "../components/PlaceSearch";

export function Today() {
  const units = useSettings((s) => s.units);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const addPlace = useSettings((s) => s.addPlace);
  const setUnits = useSettings((s) => s.setUnits);
  const current = useWeather((s) => s.current);
  const forecast = useWeather((s) => s.forecast);
  const alerts = useWeather((s) => s.alerts);
  const nowcast = useWeather((s) => s.nowcast);
  const air = useWeather((s) => s.air);
  const meta = useWeather((s) => s.meta);
  const loading = useWeather((s) => s.loading);
  const error = useWeather((s) => s.error);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const placeInfo = useWeather((s) => s.place);
  const refresh = useWeather((s) => s.refresh);
  const dark = useIsDark();
  const f = useMemo(() => new Formatter(units), [units]);

  const zone = placeInfo?.timeZone ?? current?.timeZone ?? null;
  const nowMin = useMemo(() => nowMinutesInZone(zone), [zone, fetchedAt]);
  const warning = hasWarningLevel(alerts);
  const headline = useMemo(() => nowcastHeadline(nowcast, zone), [nowcast, zone]);
  // Today's UV peak, mirroring uv.todayMax for the wear line and the glance chip.
  const todayDate = forecast?.hourly[0]?.start.slice(0, 10) ?? "";
  const uvToday = air?.hourly.uvIndex
    .map((uv, i) => (uv != null && air.hourly.time[i]?.startsWith(todayDate) ? uv : null))
    .filter((uv): uv is number => uv != null) ?? [];
  const uvPeak = uvToday.length ? Math.max(...uvToday) : air?.current?.uvIndex ?? null;
  const wear = forecast && forecast.hourly.length ? wearLine(forecast.hourly, nowMin, uvPeak) : null;
  const today = forecast?.daily[0] ?? null;

  if (sortedPlaces(places).length === 0) {
    return (
      <Onboarding
        onPick={(r) => addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon })}
        units={units}
        setUnits={setUnits}
        error={error}
        loading={loading}
      />
    );
  }

  return (
    <div className="stack">
      {error && (
        <div className="message-card" role="alert">
          <span>{error}</span>
          <button type="button" className="text-button" onClick={() => {
            const p = activePlace({ places, active });
            if (p) void refresh(p.lat, p.lon);
          }}>
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      )}
      {!current && !loading && !error && <p className="muted pad">Loading the forecast…</p>}
      {current && (
        <>
          <HeroCard current={current} today={today} warning={warning} dark={dark} headline={headline} wear={wear} f={f} />
          <AlertBanner alerts={alerts} timeZone={zone} />
          <GlanceRow
            aqi={air?.current?.usAqi ?? null}
            uvNow={air?.current?.uvIndex ?? null}
            uvPeak={uvPeak}
            sunrise={today?.sunrise ?? null}
            sunset={today?.sunset ?? null}
            nowMinutes={nowMin}
          />
          <SunArc sunrise={today?.sunrise ?? null} sunset={today?.sunset ?? null} nowMinutes={nowMin} />
        </>
      )}
      {forecast && <HourlyTable hourly={forecast.hourly} f={f} />}
      {forecast && <DailyCard daily={forecast.daily} f={f} timeZone={zone} />}
      <SourcesFooter current={current} air={air} fetchedAt={fetchedAt} meta={meta} />
    </div>
  );
}

/**
 * First run, mirroring Onboarding in ui/home/HomeScreen.kt: units, then a place.
 * (The web has no interests to switch on — the API serves one fixed set of cards.)
 */
function Onboarding({ onPick, units, setUnits, error, loading }: {
  onPick: (r: GeoResult) => void;
  units: "us" | "metric";
  setUnits: (u: "us" | "metric") => void;
  error: string | null;
  loading: boolean;
}) {
  const [locateError, setLocateError] = useState<string | null>(null);
  const useMyLocation = async () => {
    setLocateError(null);
    try {
      onPick(await locateBrowser());
    } catch (e) {
      setLocateError(e instanceof Error ? e.message : "Couldn't get a location.");
    }
  };
  return (
    <div className="onboarding">
      <WeatherIcon condition={{ isDay: true, codes: [{ code: "sct", pop: null }, { code: "few", pop: null }] }} size={96} label="Partly cloudy" />
      <h1>Welcome to Northvane</h1>
      <p className="muted center">
        Free forecasts, radar and alerts from the National Weather Service. No accounts —
        everything stays in this browser.
      </p>
      <h2 className="section-label">Units</h2>
      <div className="chip-row" role="group" aria-label="Units">
        <button type="button" className={`filter-chip ${units === "us" ? "selected" : ""}`} aria-pressed={units === "us"} onClick={() => setUnits("us")}>
          °F, mph, in
        </button>
        <button type="button" className={`filter-chip ${units === "metric" ? "selected" : ""}`} aria-pressed={units === "metric"} onClick={() => setUnits("metric")}>
          °C, km/h, mm
        </button>
      </div>
      <h2 className="section-label">Find a place</h2>
      <PlaceSearch onPick={(r) => { onPick(r); }} />
      <button type="button" className="primary-button" onClick={() => void useMyLocation()}>
        <LocateFixed size={16} aria-hidden="true" /> Use my location
      </button>
      {loading && <p className="muted">Loading…</p>}
      {(error || locateError) && <p className="error-text" role="alert">{locateError ?? error}</p>}
      <p className="fineprint muted">Your location is only used to fetch the forecast.</p>
    </div>
  );
}
