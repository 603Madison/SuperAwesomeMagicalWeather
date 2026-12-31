import { useMemo } from "react";
import { LocateFixed, Search } from "lucide-react";
import { activePlace, sortedPlaces, useIsDark, useSettings, useWeather } from "../lib/state";
import { hasWarningLevel } from "../lib/theme";
import { Formatter } from "../lib/units";
import { nowMinutesInZone, todayDateInZone } from "../lib/time";
import { todayHeadline, wearLine } from "../lib/headline";
import { locateBrowser, placeNickname } from "../lib/locate";
import { WeatherIcon } from "../components/WeatherIcon";
import { HeroCard } from "../components/HeroCard";
import { AlertBanner } from "../components/AlertBanner";
import { GlanceRow } from "../components/GlanceRow";
import { SunArc } from "../components/SunArc";
import { HourlyTable } from "../components/HourlyTable";
import { DailyCard } from "../components/DailyCard";
import { SourcesFooter } from "../components/SourcesFooter";
import { Notice, Skeleton } from "../components/ui";
import { AirCard } from "../components/cards/AirCard";
import { AuroraCard } from "../components/cards/AuroraCard";
import { StormCard2 } from "../components/cards/StormCard2";
import { RiversCard } from "../components/cards/RiversCard";
import { TidesCard } from "../components/cards/TidesCard";
import { PollenCard } from "../components/cards/PollenCard";
import { AlertStatusNote } from "../components/AlertStatusNote";
import { alertStatus } from "../lib/alertstatus";

/**
 * The Today workspace: hero across the main columns, hourly and 7-day beside it, and the glance
 * rail on the right — AQI/UV, sun, aurora, storm watch (the v2 card when the trigger fires, the
 * quiet totals otherwise), did-it-rain, rivers, tides, pollen.
 * At <1100px the rail falls into a card grid under the main column; <760px everything stacks.
 */
export function Today({ onSearch }: { onSearch: () => void }) {
  const units = useSettings((s) => s.units);
  const places = useSettings((s) => s.places);
  const active = useSettings((s) => s.active);
  const addPlace = useSettings((s) => s.addPlace);
  const heating = useSettings((s) => s.heating);
  const palette = useSettings((s) => s.palette);
  const current = useWeather((s) => s.current);

  const forecast = useWeather((s) => s.forecast);
  const alerts = useWeather((s) => s.alerts);
  const alertsFailed = useWeather((s) => s.failedSlices.includes("alerts"));
  const alertsOkAt = useWeather((s) => s.lastOkAt.alerts);
  const alertsSource = useWeather((s) => s.alertsSource);
  const nowcast = useWeather((s) => s.nowcast);
  const air = useWeather((s) => s.air);
  const aurora = useWeather((s) => s.aurora);
  const meta = useWeather((s) => s.meta);
  const history = useWeather((s) => s.history);
  const rivers = useWeather((s) => s.rivers);
  const outages = useWeather((s) => s.outages);
  const tides = useWeather((s) => s.tides);
  const pollen = useWeather((s) => s.pollen);
  const loading = useWeather((s) => s.loading);
  const error = useWeather((s) => s.error);
  const fetchedAt = useWeather((s) => s.fetchedAt);
  const placeInfo = useWeather((s) => s.place);
  const refresh = useWeather((s) => s.refresh);
  const dark = useIsDark();
  const f = useMemo(() => new Formatter(units), [units]);
  const home = useMemo(() => activePlace({ places, active }), [places, active]);

  const zone = placeInfo?.timeZone ?? current?.timeZone ?? null;
  const nowMin = useMemo(() => nowMinutesInZone(zone), [zone, fetchedAt]);
  const warning = hasWarningLevel(alerts);
  const headline = useMemo(
    () => forecast ? todayHeadline(forecast.hourly, forecast.daily, nowcast, zone, f).join(" ") || null : null,
    [forecast, nowcast, zone, f],
  );
  // Today's UV peak, mirroring uv.todayMax for the wear line and the glance chip.
  const today = forecast?.hourly[0]?.start.slice(0, 10) ?? todayDateInZone(zone);
  const uvToday = air?.hourly.uvIndex
    .map((uv, i) => (uv != null && air.hourly.time[i]?.startsWith(today) ? uv : null))
    .filter((uv): uv is number => uv != null) ?? [];
  const uvPeak = uvToday.length ? Math.max(...uvToday) : air?.current?.uvIndex ?? null;
  const wear = forecast && forecast.hourly.length ? wearLine(forecast.hourly, nowMin, uvPeak) : null;
  const day0 = forecast?.daily.find((d) => d.date === today) ?? forecast?.daily[0] ?? null;
  const pollenWorst = pollen?.available ? pollenWorstToday(pollen, today) : null;

  if (sortedPlaces(places).length === 0) return <Onboarding onPick={(r) => addPlace({ nickname: placeNickname(r), lat: r.lat, lon: r.lon })} onSearch={onSearch} />;

  const retry = () => { if (home) void refresh(home.lat, home.lon); };

  if (!current && !forecast && loading) {
    return (
      <div className="today-grid">
        <div className="today-main">
          <Skeleton className="sk-hero" />
          <Skeleton height={16} />
          <div className="today-subgrid">
            <Skeleton height={340} />
            <Skeleton height={340} />
          </div>
        </div>
        <div className="today-rail">
          <Skeleton height={180} />
          <Skeleton height={160} />
          <Skeleton height={160} />
        </div>
      </div>
    );
  }

  return (
    <div className="today-grid">
      <div className="today-main">
        {error && (
          <Notice tone="error" onRetry={retry}>
            {error} Nothing loaded for {home?.nickname ?? "this place"} — the next retry is already scheduled.
          </Notice>
        )}
        {current ? (
          <HeroCard current={current} today={day0} warning={warning} dark={dark} palette={palette} headline={headline} wear={wear} f={f} />
        ) : !loading && !error ? (
          <Notice tone="info" onRetry={retry}>The forecast service didn't answer. Retry?</Notice>
        ) : null}
        <AlertBanner alerts={alerts} timeZone={zone} place={home ? { lat: home.lat, lon: home.lon } : null} f={f} />
        {/* No banner can mean "no alerts" OR "couldn't check": the second must say so here. */}
        {!error && (alertsFailed || (alertsSource === "iem" && alerts.length > 0)) && (
          <AlertStatusNote status={alertStatus({ failed: alertsFailed, alerts, lastOkAt: alertsOkAt, source: alertsSource })} timeZone={zone} onRetry={retry} />
        )}
        {current && (
          <GlanceRow
            aqi={air?.current?.usAqi ?? null}
            uvNow={air?.current?.uvIndex ?? null}
            uvPeak={uvPeak}
            sunrise={day0?.sunrise ?? null}
            sunset={day0?.sunset ?? null}
            nowMinutes={nowMin}
            pollenIndex={pollenWorst}
          />
        )}
        {/* Front and center (owner, 2026-12-27): the storm card leads the content column,
            where the phone puts TodayCard.STORM — first movable card under the glance row —
            not buried in the side rail. Quiet days fall back to the totals card in place. */}
        {forecast && (
          <StormCard2 hourly={forecast.hourly} daily={forecast.daily} alerts={alerts} history={history}
            rivers={rivers} past={forecast.past} outages={outages} placeKey={home ? `${home.lat},${home.lon}` : null}
            f={f} timeZone={zone} />
        )}
        <div className="today-subgrid">
          {forecast && <HourlyTable hourly={forecast.hourly} f={f} timeZone={zone} />}
          {forecast && (
            <DailyCard daily={forecast.daily} hourly={forecast.hourly} alerts={alerts} history={history}
              rivers={rivers} heating={heating} f={f} timeZone={zone} />
          )}
        </div>
        {loading && !current && <p className="muted">Loading the forecast…</p>}
        <SourcesFooter current={current} air={air} fetchedAt={fetchedAt} meta={meta} />
      </div>
      <aside className="today-rail" aria-label="At a glance">
        {air && <AirCard air={air} />}
        {day0 && <SunArc sunrise={day0.sunrise} sunset={day0.sunset} nowMinutes={nowMin} />}
        {aurora && forecast && (
          <AuroraCard bands={aurora.bands} zone={zone} latitude={home?.lat ?? null} longitude={home?.lon ?? null}
            hourly={forecast.hourly} daily={forecast.daily} />
        )}
        {rivers && rivers.gages.length > 0 && <RiversCard rivers={rivers} f={f} timeZone={zone} />}
        {tides?.station && <TidesCard tides={tides} f={f} timeZone={zone} />}
        {pollen?.available && <PollenCard pollen={pollen} />}
      </aside>
    </div>
  );
}

/** The Today rail's pollen chip index: today's worst of the day's types (GlanceRow.kt weight). */
function pollenWorstToday(pollen: { days?: { date: string; types: { index: number | null }[] }[] }, today: string): number | null {
  const day = pollen.days?.find((d) => d.date === today) ?? pollen.days?.[0];
  const indexes = (day?.types ?? []).map((t) => t.index).filter((i): i is number => i != null);
  return indexes.length ? Math.max(...indexes) : null;
}

/**
 * First run: a desktop welcome panel instead of the phone's stacked onboarding (ui/home/
 * HomeScreen.kt). Units live in the top bar; here it's find-a-place, nothing else.
 */
function Onboarding({ onPick, onSearch }: {
  onPick: (r: { name: string; admin1?: string | null; country?: string | null; lat: number; lon: number }) => void;
  onSearch: () => void;
}) {
  const error = useWeather((s) => s.error);
  const useMyLocation = async () => {
    try {
      const r = await locateBrowser();
      onPick(r);
    } catch {
      // The palette shows the same failure text; onboarding just doesn't move.
    }
  };
  return (
    <section className="onboarding card">
      <WeatherIcon condition={{ isDay: true, codes: [{ code: "sct", pop: null }, { code: "few", pop: null }] }} size={96} label="Partly cloudy" />
      <h1>SuperAwesomeMagicalWeather</h1>
      <p className="muted">
        Free forecasts, radar and alerts from the National Weather Service — on your desktop.
        No accounts; everything stays in this browser.
      </p>
      <div className="onboarding-actions">
        <button type="button" className="primary-button" onClick={onSearch}>
          <Search size={16} aria-hidden="true" /> Search places <kbd>⌘K</kbd>
        </button>
        <button type="button" className="secondary-button" onClick={() => void useMyLocation()}>
          <LocateFixed size={16} aria-hidden="true" /> Use my location
        </button>
      </div>
      <p className="fineprint muted">Your location is only used to fetch the forecast.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}
