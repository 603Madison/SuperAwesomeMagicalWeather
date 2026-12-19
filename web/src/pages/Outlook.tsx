import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { activePlace, useSettings, useWeather } from "../lib/state";
import { Formatter } from "../lib/units";
import { nowMinutesInZone, todayDateInZone } from "../lib/time";
import { gageRising, nearbyWaterTempC, nearestGage } from "../lib/water";
import { hasWarningLevel } from "../lib/theme";
import { SunArc } from "../components/SunArc";
import { Notice } from "../components/ui";
import { ActivitiesCard } from "../components/cards/ActivitiesCard";
import { AirCard } from "../components/cards/AirCard";
import { AuroraCard } from "../components/cards/AuroraCard";
import { DryingCard } from "../components/cards/DryingCard";
import { FoliageCard } from "../components/cards/FoliageCard";
import { GardenCard, gardenVisible } from "../components/cards/GardenCard";
import { PollenCard } from "../components/cards/PollenCard";
import { RiversCard } from "../components/cards/RiversCard";
import { SapCard } from "../components/cards/SapCard";
import { TidesCard } from "../components/cards/TidesCard";

/**
 * The Outlook route, grouped the way the mobile ui/outlook/OutlookScreen.kt groups its cards —
 * Outdoors / Water / Home / Seasonal, each rendered only when it has one — spread across a
 * desktop grid instead of a phone column. Water and pollen hide when the endpoints have no data
 * or no key (docs: /api/pollen answers available:false without SAMW_POLLEN_KEY).
 */
export function Outlook() {
  const units = useSettings((s) => s.units);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const air = useWeather((s) => s.air);
  const aurora = useWeather((s) => s.aurora);
  const forecast = useWeather((s) => s.forecast);
  const history = useWeather((s) => s.history);
  const rivers = useWeather((s) => s.rivers);
  const tides = useWeather((s) => s.tides);
  const pollen = useWeather((s) => s.pollen);
  const alerts = useWeather((s) => s.alerts);
  const placeInfo = useWeather((s) => s.place);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const loading = useWeather((s) => s.loading);
  const f = useMemo(() => new Formatter(units), [units]);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);
  const zone = placeInfo?.timeZone ?? null;
  const today = forecast?.daily[0] ?? null;
  const nowMin = useMemo(() => nowMinutesInZone(zone), [zone, fetchedAt]);
  const latitude = home?.lat ?? null;

  const waterTemp = nearbyWaterTempC(rivers, tides);
  const rising = nearestGage(rivers) != null && gageRising(nearestGage(rivers)!);

  const outdoors: ReactNode[] = [];
  if (forecast && latitude != null) {
    outdoors.push(
      <ActivitiesCard
        key="activities"
        daily={forecast.daily}
        hourly={forecast.hourly}
        history={history}
        rivers={rivers}
        tides={tides}
        alerts={alerts}
        f={f}
        timeZone={zone}
      />,
    );
  }
  if (today) outdoors.push(<SunArc key="sun" sunrise={today.sunrise} sunset={today.sunset} nowMinutes={nowMin} />);
  if (aurora) outdoors.push(<AuroraCard key="aurora" bands={aurora.bands} zone={zone} latitude={latitude} />);

  const water: ReactNode[] = [];
  if (rivers && rivers.gages.length > 0) water.push(<RiversCard key="rivers" rivers={rivers} f={f} timeZone={zone} />);
  if (tides?.station) water.push(<TidesCard key="tides" tides={tides} f={f} timeZone={zone} />);

  const homeGroup: ReactNode[] = [];
  if (air) homeGroup.push(<AirCard key="air" air={air} />);
  if (pollen?.available) homeGroup.push(<PollenCard key="pollen" pollen={pollen} />);
  if (forecast && forecast.hourly.length > 0) {
    homeGroup.push(<DryingCard key="drying" hourly={forecast.hourly} daily={forecast.daily} timeZone={zone} />);
  }
  if (forecast && gardenVisible(zone)) {
    homeGroup.push(<GardenCard key="garden" daily={forecast.daily} history={history} f={f} timeZone={zone} />);
  }

  const seasonal: ReactNode[] = [];
  if (forecast && latitude != null) {
    seasonal.push(<FoliageCard key="foliage" daily={forecast.daily} history={history} latitude={latitude} timeZone={zone} />);
    seasonal.push(
      <SapCard
        key="sap"
        daily={forecast.daily}
        hourly={forecast.hourly}
        history={history}
        f={f}
        latitude={latitude}
        timeZone={zone}
      />,
    );
  }

  const groups: [string, ReactNode[]][] = [
    ["Outdoors", outdoors],
    ["Water", water],
    ["Home", homeGroup],
    ["Seasonal", seasonal],
  ];
  const anything = groups.some(([, cards]) => cards.length > 0);

  if (!home) return <Notice tone="info">Add a place first (⌘K) — the outlook is built from its forecast.</Notice>;

  return (
    <div className="outlook-grid">
      <p className="outlook-sub muted">
        {home.nickname} · {todayDateInZone(zone)}{hasWarningLevel(alerts) ? " · a warning is in effect" : ""}
        {waterTemp != null ? ` · water ${f.temperature(waterTemp)}` : ""}
        {rising ? " · river rising" : ""}
      </p>
      {!anything && loading && <p className="muted">Loading the outlook…</p>}
      {!anything && !loading && (
        <section className="card empty-outlook">
          <h2>Nothing to plan right now</h2>
          <p className="muted">
            Cards appear here in season: outdoor activities, rivers & tides, your garden, clothes
            drying, fall foliage and maple sap. Pollen shows up when the server has a key.
          </p>
          <Link to="/settings" className="text-button">Settings</Link>
        </section>
      )}
      {groups.map(([title, cards]) =>
        cards.length > 0 ? (
          <section key={title} className="outlook-group" aria-label={title}>
            <h2 className="group-label">{title}</h2>
            <div className="group-cards">{cards}</div>
          </section>
        ) : null,
      )}
    </div>
  );
}
