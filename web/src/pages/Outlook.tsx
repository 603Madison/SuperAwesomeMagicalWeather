import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { activePlace, useSettings, useWeather } from "../lib/state";
import { Formatter } from "../lib/units";
import { nowMinutesInZone, todayDateInZone } from "../lib/time";
import { activityContext, scoreActivities } from "../lib/activities";
import { auroraOutlook } from "../lib/aurora";
import { sapInSeason } from "../lib/seasonal";
import { gageRising, nearbyWaterTempC, nearestGage } from "../lib/water";
import { hasWarningLevel } from "../lib/theme";
import { SunArc } from "../components/SunArc";
import { Notice } from "../components/ui";
import { ActivityBoard, bestPick } from "../components/outlook/ActivityBoard";
import { WeekGlance } from "../components/outlook/WeekGlance";
import { WeekAhead } from "../components/outlook/WeekAhead";
import { AirCard } from "../components/cards/AirCard";
import { AuroraCard } from "../components/cards/AuroraCard";
import { DryingCard } from "../components/cards/DryingCard";
import { FoliageCard } from "../components/cards/FoliageCard";
import { GardenCard, gardenVisible } from "../components/cards/GardenCard";
import { PollenCard } from "../components/cards/PollenCard";
import { RiversCard } from "../components/cards/RiversCard";
import { SapCard } from "../components/cards/SapCard";
import { TidesCard } from "../components/cards/TidesCard";
import { StormCard2 } from "../components/cards/StormCard2";
import { stormWatch } from "../lib/storm";

/**
 * The Outlook dashboard, not a card list: a full-width "at a glance" strip of stat tiles up top,
 * then the week's activity heat matrix as the hero, and the rest laid across a 12-column grid by
 * weight (Outdoors / Water / Home / Seasonal bands, the mobile OutlookScreen.kt groups). Water,
 * pollen and friends still hide when their endpoints have no data or key (docs: /api/pollen
 * answers available:false without SAMW_POLLEN_KEY). All computation stays in lib/.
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
  const outages = useWeather((s) => s.outages);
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

  // One scoring pass feeds the matrix, the glance tiles and the best-pick line.
  const ctx = useMemo(() => activityContext(history, waterTemp, rising, alerts), [history, waterTemp, rising, alerts]);
  const days = useMemo(
    () => (forecast ? scoreActivities(forecast.daily, forecast.hourly, ctx, f, zone, 7) : []),
    [forecast, ctx, f, zone],
  );
  const best = useMemo(() => bestPick(days, forecast?.hourly ?? [], zone), [days, forecast, zone]);

  // The aurora surfaces all answer one question (lib/aurora): is anything visible tonight or
  // tomorrow night? No → no Outlook tile, no side card, no mention anywhere (the brief's ask).
  const auroraOn = !!(aurora && forecast && home)
    && auroraOutlook(aurora.bands, forecast.daily, forecast.hourly, home.lat, home.lon, zone).nights.length > 0;

  const outdoorCards: ReactNode[] = [];
  if (forecast && days.length > 0) {
    outdoorCards.push(
      <div key="activities" className="col-8"><ActivityBoard days={days} hourly={forecast.hourly} timeZone={zone} /></div>,
    );
  }
  if (today || auroraOn) {
    outdoorCards.push(
      <div key="side" className="col-4 outlook-side" aria-label="Sky">
        {today && <SunArc sunrise={today.sunrise} sunset={today.sunset} nowMinutes={nowMin} />}
        {auroraOn && forecast && aurora && home && (
          <AuroraCard bands={aurora.bands} zone={zone} latitude={home.lat} longitude={home.lon}
            hourly={forecast.hourly} daily={forecast.daily} />
        )}
      </div>,
    );
  }

  const water: ReactNode[] = [];
  if (rivers && rivers.gages.length > 0) water.push(<div key="rivers" className="col-6"><RiversCard rivers={rivers} f={f} timeZone={zone} /></div>);
  if (tides?.station) water.push(<div key="tides" className="col-6"><TidesCard tides={tides} f={f} timeZone={zone} /></div>);

  const homeGroup: ReactNode[] = [];
  // A hot storm trigger (lib/storm.ts) puts the full v2 card atop the Home band; quiet days stay
  // with the Week-ahead strip below (fallback=false: no duplicate totals card on this page).
  const stormOn = !!(forecast && stormWatch(forecast.hourly, forecast.daily, zone).triggered);
  if (forecast && stormOn) {
    homeGroup.push(
      <div key="storm2" className="col-12">
        <StormCard2 hourly={forecast.hourly} daily={forecast.daily} alerts={alerts} history={history}
          rivers={rivers} past={forecast.past} outages={outages} placeKey={home ? `${home.lat},${home.lon}` : null}
          f={f} timeZone={zone} fallback={false} />
      </div>,
    );
  }
  // The week's hazard columns (the mobile day-row marks, widened out), now with the closure and
  // drive bands underneath the outage bars.
  if (forecast) {
    homeGroup.push(
      <div key="week-ahead" className="col-12">
        <WeekAhead daily={forecast.daily} hourly={forecast.hourly} alerts={alerts} history={history} rivers={rivers} f={f} timeZone={zone} />
      </div>,
    );
  }
  const gardenShown = !!(forecast && gardenVisible(zone));
  if (air) homeGroup.push(<div key="air" className={pollen?.available ? "col-8" : "col-12"}><AirCard air={air} /></div>);
  if (pollen?.available) homeGroup.push(<div key="pollen" className="col-4"><PollenCard pollen={pollen} /></div>);
  if (forecast && forecast.hourly.length > 0) {
    homeGroup.push(
      <div key="drying" className={gardenShown ? "col-6" : "col-12"}>
        <DryingCard hourly={forecast.hourly} daily={forecast.daily} timeZone={zone} />
      </div>,
    );
  }
  if (gardenShown && forecast) {
    homeGroup.push(<div key="garden" className="col-6"><GardenCard daily={forecast.daily} history={history} f={f} timeZone={zone} /></div>);
  }

  // Both seasonal cards gate themselves on the calendar; the surviving one takes the whole row.
  const seasonalShown = !!(forecast && latitude != null);
  const sapShown = !!(seasonalShown && forecast && sapInSeason(todayDateInZone(zone), latitude!));
  const seasonal: ReactNode[] = [];
  if (seasonalShown && forecast) {
    seasonal.push(
      <div key="foliage" className={sapShown ? "col-6" : "col-12"}>
        <FoliageCard daily={forecast.daily} history={history} latitude={latitude!} timeZone={zone} />
      </div>,
    );
    if (sapShown) {
      seasonal.push(
        <div key="sap" className="col-6">
          <SapCard daily={forecast.daily} hourly={forecast.hourly} history={history} f={f} latitude={latitude!} timeZone={zone} />
        </div>,
      );
    }
  }

  const bands: [string, ReactNode[]][] = [
    ["Outdoors", outdoorCards],
    ["Water", water],
    ["Home", homeGroup],
    ["Seasonal", seasonal],
  ];
  const anything = bands.some(([, cards]) => cards.length > 0);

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
      {anything && (
        /* The aurora tile follows the same gate as the cards: null unless a night is visible. */
        <WeekGlance days={days} daily={forecast?.daily ?? []} aurora={auroraOn ? aurora : null} best={best} timeZone={zone} />
      )}
      {bands.map(([title, cards]) =>
        cards.length > 0 ? (
          <section key={title} className="outlook-group" aria-label={title}>
            <h2 className="band-label">{title}</h2>
            <div className="outlook-band">{cards}</div>
          </section>
        ) : null,
      )}
    </div>
  );
}
