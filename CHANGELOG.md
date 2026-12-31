# Changelog

All notable changes to SuperAwesomeMagicalWeather (called Northvane before 1.7.0). The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **The weather on SuperAwesomeMagicalMobile's lock screen**: the app now offers the system one line, like "54°. Rain from 3 PM", or a warning's name while one is active. No place name, nothing older than two hours, and only the phone's own system can read it. While the lock screen asks for it, the forecast refreshes at most about hourly, within Backwoods limits. On other phones nothing changes.

### Fixed
- **Finding a city or ZIP code on phones without Google**: typing a place found nothing there, because Android leaves place search to a Google app. The app now asks Open-Meteo's free geocoder when the phone has no place search of its own, as the desktop and Mini apps already do. Only the text you type is sent. On phones with a built-in place search nothing changes.

## [2.12.0] - 2026-12-28

Fixes from a full review of the 2.5–2.11 work: the server, the web app, the storm and risk ratings, and the release process.

### Security
- **Server:** rate limits on every API route (stricter for map layers and pollen), so nobody can run up your Google Pollen bill or Open-Meteo quota. Web-push subscriptions only accept real browser push services, are capped in number, and the server no longer sends requests to addresses a visitor chooses. The Content Security Policy also forbids `<base>` and plugins. New settings: see server/README.md.
- **Server:** the home WeeWX station is used only for places within its radius (set `SAMW_WEEWX_LAT`/`SAMW_WEEWX_LON`); before, every place showed the station's readings.

### Fixed
- **Alerts on the server and web app:** the same failure as 2.11.10's: a weather.gov outage left a pre-storm "no alerts" answer cached for up to 24 hours. Now the Iowa Environmental Mesonet backs it up, a failed check is shown as "Couldn't check alerts" with the last known alerts, and one event is never notified twice.
- **Web notifications** never arrived (the service worker read its token from storage it can't reach); Settings › Test notification now sends a real push.
- **Morning drive** counted snow only from midnight, so an evening dump read "Roads looking fine"; it now counts from 6 PM the evening before.
- **School and work closures** no longer change with a separate storm days later.
- **Power outage** "Very high" needs a real ice, snow, thunder or heat threat, not a 20% chance of thunder.
- **Flood:** coastal and lakeshore alerts get their own levels (a Coastal Flood Warning read as an inland "Flooding expected"); a Hydrologic Outlook no longer shows a blank chip ("Flooding unlikely").
- **Storm totals** are a best estimate again (the middle of a forecast range, not its top), on the phone, web and server alike.
- **Frost tonight** warns gardeners at the spring and fall threshold again, not only for December's hard frosts.
- **Storm card:** units follow your setting everywhere (no more "mph" in metric or doubled ″), the chart shows each peak in its own unit, the "Storm passed" recap covers the whole storm and only says what's true, and black ice says "likely" or "possible" as it is.
- **Server:** the OpenWeatherMap fallback works (it sent the wrong parameters); outages never show a total for the wrong area; rain isn't overstated in snow; the Tonight push can't be skipped; Safari push works.
- **Web:** the outage row names the right town after switching places; the radar's keys no longer hijack buttons; the radar loads on its own, so the app opens faster.
- Mini can't crash on an unusual time zone; the river's rise counts for today only.

### Added
- Off switches for the closures, morning drive and flood ratings (Settings › Today, under "In each day's details"), and for Mini's risk lines.

### Changed
- Releases now test the server and web app before publishing, the container image is built from the released commit (betas don't move `:latest`), and F-Droid changelogs are checked for length.

## [2.11.10] - 2026-12-28

An urgent fix for alerts, released on its own during the Dec 28 storm.

### Fixed
- **"No active alerts" while alerts were in effect.** When weather.gov's alert service failed (it answered every request with an error during the storm), the app treated the failure as "no alerts", and a refresh that failed outright left an old snapshot on screen as if it were current. Now:
  - When weather.gov doesn't answer, alerts come from the Iowa Environmental Mesonet's copy of the National Weather Service's warnings, watches and advisories, marked as such (without their full text).
  - If that fails too, Alerts, Today, Mini and the watch say **"Couldn't check alerts"** and keep the last known alerts that haven't ended. Alerts last checked more than 75 minutes ago count as unchecked.
  - One event is never notified twice when the source changes, and "No active alerts" names your place rather than the Weather Service's nearest town.

## [2.11.9] - 2026-12-28

### Added
- **The storm tracker v3 came to the phone**: the intensity strip is now a drawn curve — stacked rain/snow/ice bars with the gust line riding over them, a now marker, and unit hints in the corners — and **tapping the chart picks an hour** and captions its exact numbers (the phone's answer to the web's hover). The window line counts down ("Tomorrow 8 AM → Tue 6 AM · in 11 h") and the risk chips carry their 0–100 scores like the web meters. All models unchanged — same core code as web.
- **The mini app shows the risk verdicts** (mini feature assessment, 2026-12-28): a terse "Risks: tomorrow power high, tomorrow flood high" line under the storm totals on the home screen, and a full **Risks** section on every day's detail screen — power outage, flood, black ice, school & work, stores & deliveries, morning drive — using the exact thresholds and `StormV2Text` wording of the full apps. The data was already inside mini's downloaded snapshot (`Outlooks.annotate` runs in core), so this costs zero extra bytes and the verdicts can never drift between apps.

### Changed
- **The web storm curve names its units** (owner: "put units on the chart, or at least let me hover"): the legend now reads "rain (in/h) · gusts (mph)", the plot corners print each series' peak, and every hour carries a full-height hover column with that hour's exact snow/rain/ice/gust numbers.
### Fixed
- **7-day temperatures could vanish on wide screens** (owner: "why is tomorrow missing temperatures?"): at ≥1440px the day rows hide their outer temperature columns and draw the numbers inside the range bar — but a day with a flat temperature range (a warm, wet storm day that never cools off) gets a bar too narrow to hold them, and the numbers disappeared entirely. Rows with a bar under the label threshold now restore the outer temperatures for just that row.

## [2.11.8] - 2026-12-28

### Added
- **The storm card is now the A2 dashboard** (owner mockup approval): a countdown header, the unboxed stats line (rain/snow/ice, peak gust *and when*, heaviest hour, hours-over-40), one SVG curve that stacks the hourly precipitation bars under a continuous gust line with begin/now/end markers, three data-derived "what to expect" sentences, and risk meters showing each verdict with its 0–100 score bar (tap for the same why-lists).
- **A live utility-outage row** — the feature the owner asked for: "% and number of people out of power in your town." New `/api/outages` reads the same public feed Eversource's own map polls (Eversource territory: the seacoast and western NH), best-effort and schema-tolerant, cached 5 minutes, degrading silently when a utility reshuffles its JSON. Counts are the utility's, refreshed on their cadence.
- **The storm tracker persists for a day after a storm** and shows history (owner: "make it persist for a day or so after the storm, and show historical information"). New `/api/forecast?past=N` returns the hours *behind* now (Open-Meteo analysis — labelled as estimates, not station logs); the card snapshots itself to localStorage while live and, once the trigger lapses, returns for ~36 h as a "Storm passed" recap of what actually fell versus what was forecast.

### Changed
- **Gusts no longer cause delays or closures** (owner: "gusts should not cause delays and closings, that is inaccurate"). The school model's 25-mph wind term is gone entirely, and the stores model's outage bonus now only counts when the outage's own cause is ice/snow weight — not a windy day that happens to knock a line down. Wind was the last non-precipitation factor in closures; golden vectors (model 7) add pin cases for both sides of the stores gate.

## [2.11.7] - 2026-12-28

*(Not tagged separately — v2.11.8 was cut before this build could clear the flaky iOS pool, so the wind-label fix below shipped inside **v2.11.8**. Documented here for the changelog record.)*

### Changed
- **The web hourly rail speaks plainly** (owner: "wtf is the wind speed? nobody is going to know what g22 means" — issue #34). The wind cell now shows its unit — `↘ 8 mph` — instead of a bare number, and gusts get their own spelled-out line (`gust 24`) whenever they matter: at least 8 mph above the wind, or 20 mph outright (the phone's bolding rule). Rain amounts carry their unit too (`0.03″`, or `0.8 mm` in metric), so every number in the rail says what it is.

## [2.11.6] - 2026-12-28

### Changed
- **Storm card, front and center on the web** (owner: "it should be front and center, not buried down at the bottom of the list"): the Today page now puts the storm cockpit at the head of the content column — exactly where the phone orders `TodayCard.STORM`, first under the alerts and glance row — instead of third in the side rail. Quiet days fall back to the totals card in the same prominent spot.
- **The web hourly forecast got the redesign** (owner: "it takes up half the page lol"): a 36-hour, 11-column table became a compact sideways rail in the phone's shape — one slim column per hour (time, icon, temp, feels, precip with amount, wind with gusts, thunder marker), grouped under day tags, with the temperature sparkline kept on top. The full humidity/dew-point/clouds table collapses into a "Full table" disclosure one click away, and per-hour details ride in tooltips. Roughly 430px of scroll-locked table became ~200px of glanceable rail.
- **"Did it rain?" retired by default**: the card is gone from the web entirely, and the phone's copy now starts hidden (the Today-card settings can still switch it back on for anyone who liked it; anyone who had it on deliberately keeps it).
- **Fixed "Unknown" weather on the web**: a sparse NWS aviation station (Pease AFB does this nightly) reports its textDescription as the literal word "Unknown", which the web hero and browser tab printed under the temperature while the phone showed its dash. Both the server and the mobile parser now treat that word as *no* description, so every surface falls back to the icon-derived condition ("Fair", "Mostly Cloudy"…) — and when the icon is genuinely unusable, the web now shows the phone's em dash instead of the word "Unknown".

## [2.11.5] - 2026-12-27

### Changed
- **Very high is now reserved for the events that actually flatten grids** (owner: Portsmouth jumping Elevated → Very high on ten extra mph of bare-tree gusts — "very high should be like a category 4 hurricane or record-breaking ice storm, and this is not that"). The outage model caps at **High** whenever no physical wire-carrier (ice, wet snow, thunder, heat) is in play and the NWS product is below the major tier (Ice Storm Warning, Extreme Wind Warning, Hurricane Warning unlock the red): the 56 mph, 3.8-in Monday nor'easter reads High, the 0.5″ ice storm still reads Very high, the hurricane stays red. This replaces the earlier wind-only ceiling, which a saturated-ground note or a watch quietly unlocked. Golden vectors (model 6) pin both ends — "bare 56 mph nor'easter stops at high" and "hurricane warning keeps its red" — identically on phone and web.

## [2.11.4] - 2026-12-25

### Changed
- **Risk ladders, calibrated to lived experience** (owner: Barrington sat at outage "High" through a Wind Advisory day where power never flickered, and flood "Very high" off a Watch plus ~3 in). On the phone and the web alike: a bare-season wind-and-rain day now **caps at Elevated** — High+ needs a physical wire-carrier (ice, snow, thunder, heat), gusts at the damaging line (~55 mph), or a Warning-class wind/ice product. Flood risk stopped double-counting: an NWS product **floors** the rain story instead of adding to it, Watches sit at Advisory strength, and the top rung belongs to Warnings or a gauge genuinely rising fast. Genuine hazards are untouched — the ice-storm and Flash-Flood-Warning vectors still light up exactly as before, and the new golden vectors (model 5) pin both caps on both platforms.

## [2.11.3] - 2026-12-24

### Fixed
- **One storm, two levels** (owner report, Portsmouth NH): inside the same Flood Watch the 7-day panel said "Power outage risk: Very high / Flood risk: Very high" for today while the storm card's chips said "Elevated" — the chips graded only the *next morning* (Friday's milder numbers) while the card's own totals strip was event-wide. Outage and flood chips now grade the storm's worst **remaining** day, so a chip can never read below a panel of a day the same card totals; school/store closure and drive chips keep answering the morning question they actually pose. The web storm card moves to the identical rule (both platforms pin it in tests now).

## [2.11.2] - 2026-12-23

### Changed
- **The risk cards stopped crying wolf** (owner feedback: ice/frost cards popping several times a week "when the conditions aren't actually that bad"). A damp evening plus a 29 °F clear morning is now just that — no black-ice panel: residual wetness needs real water (≥0.04 in) and a real freeze to claim ice, and frost needs an actual freeze. School and store closure calls no longer cascade off a lone "possible" ice mention, the flood chip's floor rose to match, and tonight's frost line only appears when the frost is real or the freeze is hard. Same numbers on the phone and the web, pinned by new golden vectors (model 4), so neither side can drift back to jumpy.

## [2.11.1] - 2026-12-23

### Changed
- **One risk-panel design on both platforms** (owner request): in the phone's 7-day day-expansion, the flood row became the same tinted card the power-outage risk uses — colored icon, "Flood risk: High" style title, reasons with their amounts woven in ("2.00 in of rain for the day · frozen ground sheds the rain instead of soaking it in") — and the school/work, stores and drive rows share it too. The web matches: same titles, same value-embedded sentences, no more double-colon headers or "(value)" parentheses.

## [2.11.0] - 2026-12-23

### Added
- **Weather layers on the web's radar, Windy-style**: a Layers menu adds wind, gusts, temperature, humidity, pressure and cloud fields over the map — smooth colour ramps, direction arrows and animated particle streaks for the wind (silent under reduced-motion), with their own legend and Open-Meteo attribution. Scrub into the future and the field follows the forecast hour; pan or zoom and it re-samples the model. The server serves the grids fresh from the same keyless Open-Meteo API the nowcast uses (new /api/field).

### Fixed
- **Storm cards stop under-reading**: when NWS's grid goes quiet (zeroed precipitation) but the forecast prose promises amounts, both the phone and the web now take the larger, prose-backed numbers — Barrington NH's "1 and 2 inches possible" shows ~2 in on the cockpit instead of a fraction of it.
- **Power-outage risk calmed down**: wind alone never rates "very high" any more — that rung needs ice, wet snow, thunder, soaked ground, heat or an alert beside it — and bare-tree winter wind is scored 15% lighter. Portsmouth's 40 mph seacoast gusts now read "Elevated", not alarm, while an ice storm keeps its very-high. Five golden vectors pin the ladder on both platforms.

## [2.10.0] - 2026-12-23

### Added
- **Flood risk joins the cockpit chips** (phone and web): issued NWS flood products first, then the day's rain total, its heaviest hour, how full last week's ground already is, frozen-ground runoff, and a nearby gauge climbing fast. Same four rungs and colors as the outage tracker, same rule — quiet weeks show nothing — and the web's port must reproduce the core model's golden vectors before CI goes green.
- **Radar satellite underlay on the web**: a Satellite pill turns on NOAA's GOES imagery (visible by day, infrared at night, like the phone's AUTO), over the basemap and under the rain.
- **The phone's themes, on the web**: Brand, Harbor, Evergreen, Maple, Lupine, Aurora and Driftwood, plus the two dynamic ones — Live sky, which takes its palette from the current conditions, and Temperature, which lerps through the app's own colour stops. Settings › Theme color now shows both rows: the app's themes, then the web family's.
- Settings › About links the F-Droid repository (one-tap, fingerprint included) and the latest APK, for anyone reading the site on their phone.

### Changed
- The web's tonight notification now has to earn its keep: it arrives only when there's something to do — frost, pipes, black ice, an overnight storm, aurora overhead — and stays silent on ordinary evenings.

### Fixed
- Radar player: the Past/Future labels no longer clip beside the new Satellite pill, and the dBZ legend moved to the top-left corner so it stops sharing space with the controls.

## [2.9.1] - 2026-12-22

### Fixed
- **Mini on TCL flip phones** (TCL Flip 2 / Dumbphone 2): the phone's own soft-key bar at the bottom showed as an empty black strip under Mini's soft keys. Mini now puts its labels in that bar and doesn't draw its own, so it looks like the phone's built-in apps and gets that space back. Other phones are unchanged.

## [2.9.0] - 2026-12-26

### Added
- **The Storm card becomes a cockpit** (phone and web, same engine): when the next 36 hours total 5 in of snow, 0.5 in of rain, 0.1 in of ice, or gust any 40 mph, the card appears with the storm window, an hour-by-hour intensity strip (snow/rain/ice bars, gust ticks, now marker), big totals, a wind-persistence meter, and one-tap risk chips — **power outage**, **School & work** closure likelihood, **Stores & deliveries** likelihood, and **drive-ability** (Morning/Evening/Tonight: good → stay home), each expanding into the reasons behind it. Schools and stores are scored separately because they decide differently: a district rolls buses at a few inches while the supermarket waits for the lot to bury.
- The web's 7-day rows and Outlook week board carry the same closure and drive bands.

### Fixed
- Near-freezing rain (1–2 °C) no longer rates the roads "fine"; a wind-run label that truncated at rail width gets its own row.

### Under the hood
The closure and drive models live once, in core, with golden test vectors that both the Kotlin and the web's TypeScript suites must reproduce — CI fails if the phone and the website ever disagree.

## [2.8.0] - 2026-12-21

### Added
- **Browser notifications** for the web (opt-in): NWS warnings and watches for your place, rain starting within 30 minutes, and an optional 7 PM tonight summary — delivered by Web Push even with the tab closed, with per-category switches in Settings › Notifications. This is the one thing the server remembers about a browser (an opt-in file in its data volume, wipeable, unsubscribe one tap away); everything else stays as it was: no accounts, nothing stored.
- **Your WeeWX station as a source** (web server): point `SAMW_WEEWX_URL` at your skin JSON, clientraw.txt or Cumulus realtime page and current conditions come from it first, exactly like the phone app's source priority, with the green-dot badge. Stale or unreachable: silently back to NWS.
- **The app's hazard outlooks on the web**, same math as the phone: power-outage risk (leaf-on wind physics, ice, wet snow, alert floors) with the prep checklist, frozen-pipe risk, and morning frost & black ice — in every day's expander and a week-ahead strip on Outlook. Settings gains Home heating so the advice knows your furnace needs power.

### Changed
- **Aurora, on a leash**: the web's aurora card appears only when the forecast actually reaches your geomagnetic latitude tonight or tomorrow night (the app's Kp-oval model), instead of showing every quiet Kp 2.
- Today's right rail breathes: no clipped cards or cut-off figures, roomier tables and chips.
- The sun arc keeps the app's functional gold in every theme color (data semantics, not decoration).

### Fixed
- The web no longer shows "Refresh failed" when a side source lags: slow air/river/tide feeds keep their last data with an "old data" note while an amber pill says services are slow and retries happen on their own. A slow upstream on the server now answers from cache instead of erroring, and its timeout matches the app's (10 s).
- VAPID JWT signatures: the DER converter rejected every real signature (SEQUENCE tag).

## [2.7.0] - 2026-12-20

### Added
- **A basemap under the radar**: USGS The National Map tiles (the Linux app's own source) show towns, rivers and terrain beneath the reflectivity, dimmed to slate at night so the storms pop — with its attribution.
- **Theme colors from the family**: Aurora (default), Violet, Ocean and Ember, exactly as in the Music and Health web apps, plus the app's own blue as "Brand" — Settings › Theme color, applied live to accents, chips, charts and the top glow, in light and dark.
- Outlook, redesigned as a dashboard: a highlights strip (best conditions, roughest day, sun window, aurora peak), a seven-day × activity **heat matrix** with today's rings and one best-pick line, a drawn **tide curve** with the next event marked, an AQI ramp with today's marker, a 7-day drying band, big-figure river flows with trend chips — no more walls of repeated text.

### Changed
- Today's polish: a 36-hour temperature curve above the hourly table, zebra rows, iconized glance chips that scroll to their card, low/high labels inside the 7-day bars, Day | Night columns in the expander, consistent rail cards.

### Fixed
- Intermittent "Refresh failed · retry" on a slow forecast service: a lagging side source (air, rivers, tides…) no longer fails the page — its card keeps its last data with a quiet "old data" note, an amber pill says services are slow, and retrying is automatic. On the server, upstream hiccups now answer from cache (up to 24 h) instead of erroring, and the upstream timeout matches the app's (10 s).
- Outlook's activity tips could show a twice-converted temperature ("feels like 145 °F"); the units flow is corrected.

## [2.6.1] - 2026-12-19

### Fixed
- **The web app asks for your location when you open it** (the phone app's first-launch behavior) and names the place the way the app does; a URL without a place no longer pins you at 0,0 in the Atlantic.
- **The radar finally fills the screen**: the map now lays out side-by-side at full width (a flex rule had collapsed it into a narrow column) and initializes reliably even when you arrive through a shared link.

### Changed
- The web app now carries the family's styling conventions in full: the Music/Health weight-token system (Settings › **Bold text**, like a phone's), `SuperAwesome`+`MagicalWeather` brand wrap in the sidebar, the shared 15px/1.45 Lexend base, heading scale, and 248px sidebar.

## [2.6.0] - 2026-12-19

### Changed
- **The web app is its own design now.** It keeps the app's look — Lexend, the brand colors, the sky-gradient hero, the drawn weather icons — but as a desktop workspace: a place rail with ⌘K search, multi-column forecast grids that fill the screen, a full-bleed radar with keyboard-driven frame player (space, ←/→), split-view alerts, shareable URLs (`/radar`, `/today`, `?lat=&lon=`), live tab titles and unit/theme toggles in the top bar. On a phone it still collapses to the familiar single column.
- **The web app now carries the app's data**: storms totals, "Did it rain?" (observed vs forecast, from NOAA ACIS), rivers and tides (USGS, NOAA CO-OPS), pollen (with a key), the Outlook tab's activity scores with best windows, laundry drying, frost dates and growing degree days, fall foliage and sap (season-gated like the app), HRRR future-cast radar frames, alert distances ("in your spot", "12 km west of you") and the full day expander (gusts, thunder, humidity and cloud ranges).
- The server and web app no longer use the old Northvane name or package anywhere: the server is `com.weather.server`, and the app has always been SuperAwesomeMagicalWeather.

### Added
- Server endpoints behind it: `/api/history`, `/api/tides`, `/api/rivers`, `/api/pollen` (optional `SAMW_POLLEN_KEY`), future radar frames, and richer daily figures. Still keyless by default, still nothing stored about visitors.

## [2.5.0] - 2026-12-18

### Added
- **SuperAwesomeMagicalWeather server and web app**: your own weather server with the phone app's
  look in a browser, packaged as a podman (or Docker) image (`Containerfile`, `deploy/`). The
  server (`server/`) speaks to the same keyless sources as the apps — NWS forecasts, observations
  and alerts, Open-Meteo geocoding, 15-minute nowcast and air quality, EPA AirNow with a key, SWPC
  aurora and IEM radar tiles — and serves the web app with no accounts and no stored visitor data:
  units, theme and saved places stay in your browser. The web app (`web/`, React + Lexend) has the
  Today screen with its hero card, headline and wear line, the radar with its frame player, the
  Outlook tab's air, UV and aurora, and the Alerts tab, in the app's brand colors, light and dark,
  turning red under warnings. See server/README.md and docs/server-api.md.

## [2.4.3] - 2026-12-16

Libraries brought up to date; nothing you'll see changes.

### Changed
- The AI briefing's libraries: the Anthropic SDK 3.22, Jackson 2.23.1 and OpenTelemetry 1.69.0 (the last two are the security floors under the SDK, raised to their newest releases).

## [2.4.2] - 2026-12-06

Everything up to date underneath; nothing you'll see changes.

### Changed
- Libraries and build tools are on their current versions: Kotlin 2.5, Compose Multiplatform 1.13, Android Gradle Plugin 9.5.3, Compose (BOM 2026.12.00), lifecycle 2.11.1, Ktor 3.6.2, kotlinx.serialization 1.13, MapLibre 13.8, the Anthropic SDK 3.17 (for the AI briefing) and the Wear OS libraries 1.7.2; Gradle 9.9.3.
- The F-Droid repository's build tools (fdroidserver 2.4.6 and its dependencies) and the GitHub Actions the releases use are current.

## [2.4.1] - 2026-12-06

Security fixes underneath; nothing you'll see changes.

### Security
- The AI briefing's libraries are raised to releases with their security fixes: Jackson 2.21.8 (from 2.19.4, which has 16 known vulnerabilities, among them CVE-2026-54514 and CVE-2026-77310, server-side request forgery through eager DNS lookups, and CVE-2026-54512/-54513, bypasses of polymorphic type validation) and OpenTelemetry 1.68.0 (from 1.62.0, CVE-2026-118259, slow parsing of a crafted tracestate header). Both come in through the Anthropic SDK, in the phone and Linux apps; Mini and the watch app don't include it.

## [2.4.0] - 2026-11-11

SuperAwesomeMagicalWeather for Linux.

### Added
- **Linux desktop app**, the same app as on Android and iPhone in a window, with a `.deb` for Ubuntu 22.04+ (and Debian, Mint, Pop!_OS) and a `.rpm` for Fedora (and RHEL, openSUSE) in each release, each with its own Java runtime. Alerts, the morning briefing and Tonight keep coming when the app is closed, from a systemd timer for your user that runs a quick check every 15 minutes. Notifications go through the desktop's own; API keys and passwords are kept in the login keyring (GNOME Keyring or KWallet). The radar map is drawn by the app over the USGS National Map. Places are added by search, since computers have no location service the app can rely on. See docs/LINUX.md.

### Changed
- Releases are published once everything is built (APKs, the iPhone `.ipa`, the Linux packages), since published releases can't be changed. 2.2.0 and 2.3.0 went out without their `.ipa` because of this.

## [2.3.0] - 2026-11-11

Tides, a storm timeline, "did it rain?", trips, and apps for Wear OS and Garmin watches.

### Added
- **Tides on Today** for places within about 10 miles of a tide station: rising or falling, the next highs and lows with heights, and the day's curve. During a coastal flood alert, the high tides inside it are picked out. Canadian places get tides from the Canadian Hydrographic Service. Its own switch under Settings › Today; the Outlook's Rivers & tides card stays as it was.
- **Storm timeline.** During a warning, watch or advisory, the top of Alerts lays it out for your spot: when it starts, its worst hours (snow, ice or rain per hour, gusts, thunder, feels-like temperature, or the high tides for coastal flooding) and when it ends or starts easing, over the hourly forecast, with a button to the radar. The Today alert banner says when the worst is. Switch: Settings › Alerts & notifications.
- **Did it rain?** A Today card with yesterday's rain chance against what fell, the last two weeks as dots, and, after about a month, how the chances work out at this spot ("25–60%: rain 1 day in 10"), including today's. Rain comes from your WeeWX station when you have one, otherwise NOAA's daily analysis (contiguous US). Four months of records per place, about 6 KB.
- **Trips.** Any place you search for can be added to a trip with dates (the calendar button next to a search result), as a new trip or the next stop of one, for a route. A stop's Today screen shows every stop on each of its days; alerts for a stop are checked from two days before; stops drop off your places, with their cached weather, the day after the trip.
- **SuperAwesomeMagicalWeather for Wear OS**, a small standalone watch app (Wear OS 3+): temperature, headline, next-hour rain and alerts at a glance, 12 hours and 7 days, current location or searched places, alert notifications, a tile and a watch face complication. No Google Play services. A `SuperAwesomeMagicalWeather-Wear` APK comes with each release; install it with `adb` (docs/WEAR.md).
- **Garmin watch app** (Connect IQ, source in `garmin/`): a glance with temperature and next-hour rain or a warning, and pages for now, NWS alerts, 8 hours and 5 days, from the watch's position or a place you set. Garmin only hands out its watch definitions to a signed-in Garmin account, so it can't be built here or by GitHub: build it once in VS Code and copy it to the watch (docs/GARMIN.md). It hasn't been compiled yet, so the first build may need small fixes.

## [2.2.1] - 2026-11-10

Bug fixes and security hardening from a full review of the app, Mini and the new iPhone version.

### Security
- **Keys and passwords never follow a redirect.** Requests that carry a key, token or password in a header (WeeWX logins, the Pollen key, AI keys) no longer follow redirects, and are never sent over plain HTTP. Before, only `Authorization` was dropped when a server redirected elsewhere; API-key headers went along.
- **A self-hosted AI server's key only goes to that server.** The key is now saved with the server's address; changing the address (or mistyping it) no longer sends the old key to the new one. Settings › AI says when the saved key belongs to another address.
- **Addresses written as bare numbers are refused** (`134744072`, `127.1`, `0x7f.1`): resolvers read them as IP addresses, so they could pass for a local name.
- **iPhone:** plain HTTP to a "local" server name now requires every address it resolves to to be private (as on Android); every redirect hop is checked by the app; nothing is kept in the system's URL cache or cookie store; app data is excluded from iCloud and computer backups; saving a key updates the Keychain item in place, so a failed write can't lose it.

### Fixed
- **The morning briefing and Tonight were often skipped** when the app wasn't already running at that time: starting the app to post them rebooked them for tomorrow and cancelled the run. They're now rebooked only when their time or your time zone changes.
- **Custom background photo** couldn't be set on Android 8–12.
- **Reordering places a second time** in one visit could be ignored.
- A refresh error or spinner from one place could show on another after switching places.
- Two overlapping alert checks could notify the same alert twice or fail; one now waits for the other.
- A saved-places list the app can't read is left alone instead of being replaced by an empty one, and a damaged settings file no longer crashes the app on every change.
- Widget and Quick Settings tile updates can no longer crash the app.
- **Your times** were an hour off on the two days a year clocks change.
- A WeeWX `realtime.txt` with a four-digit year was read as year 4026, so a station that stopped reporting looked current.
- Times without seconds (`10:00-05:00`) are read again; numbers like 1.005 round as before 2.2.0 (1.01).
- **iPhone:** the forecast refreshes when you come back to the app; alerts and reminders no longer go missing when iOS starts the app in the background; background refresh reports back properly and does each step on its own; the widget never reads a half-written file; "Tonight" for removed places is cancelled; radar tiles that failed to load are tried again; location requests can't hang each other; long AI answers have more time.
- **Mini:** tapping an alert opens that place's alerts; scanning the QR code no longer freezes the screen; places past the 10th say their alerts aren't checked; settings survive a crash mid-save on Android 10 and earlier; radar can't be panned off the map, and a whole loop fits in memory.

## [2.2.0] - 2026-11-08

SuperAwesomeMagicalWeather on iPhone, and one typeface everywhere.

### Added
- **iPhone app.** The same app as on Android: Today, Outlook, Radar, Alerts, the AI features and every setting, from the same code. Radar draws over Apple Maps; API keys live in the iOS Keychain; alerts arrive as iOS notifications (warnings as time-sensitive); the morning briefing and Tonight arrive at the time you pick; and there's a Home Screen and Lock Screen widget. Each release has an `.ipa` to install with Sideloadly or AltStore (see docs/IOS.md).

### Changed
- **Lexend** is the typeface in the app and Mini (and on iPhone): one variable font file, bundled with the app.
- The app's screens, settings, caches and AI features now live in a shared module (Kotlin Multiplatform). Nothing changes on Android: settings, places and caches stay where they were.

## [2.1.0] - 2026-11-06

Smarter, leaner, and easier to reach.

### Added
- **Alerts for your exact spot.** Many warnings have a drawn area; the app now says "You're in the warning area" or "Warning area 6 mi east of you" on the Today banner, each alert card and the notification, and outlines the areas on the radar map.
- **Your times.** Tell the app when you're usually out (Settings › Today screen › You), and the headline speaks to them: "Rain likely for your drive home (5 PM)", "Dry for your walk (7 AM)". The morning briefing mentions them too.
- **What to wear:** a line in the top card such as "Light jacket · umbrella after 3 PM", with a setting for people who run cold or warm.
- **How the forecast has done:** under the 7-day forecast, once a week of data is in: "Forecast, last 7 days: highs ran about 3° warm, lows on target; rain called right 6 of 7 days." Each refresh notes tomorrow's forecast; NOAA's observations are the reference.
- **Smarter question suggestions** that fit the weather (during a storm: "When does the snow start?"; with aurora tonight: "Will I see the northern lights tonight?"), and a **mic button** to ask by voice with the phone's speech input.
- **Tonight:** one evening notification (7 PM by default, only when there's something to say): frost (cover plants if you garden), frozen pipe risk, black ice by morning, a storm starting overnight, rain on laundry still out, and the northern lights.
- **Send places to Mini:** Locations › Send to Mini shows a QR code; on the flip phone, Places › Add › Scan code from the main app takes a photo of it and adds the places (names and positions only).
- **Quick Settings tile:** the temperature and the next thing to know, from the last forecast; tap to open.
- **Mini** shows the headline and a big storm's totals on its home screen.

### Changed
- **Outlook cards lead with the answer:** Burn days ("Burn Tuesday" and a week of colored dots), Heating ("Run: heat pump", the most pressing chore and a week of dots), Garden (only crops with something to do now) and Maple sap; the rest is under **Details**.
- The AI's question context includes your times, what to wear and how the forecast has done.

## [2.0.2] - 2026-11-06

### Fixed
- **Dark mode text:** the Outlook group headings, the radar's time and playback panel, the map legend and the satellite button showed dark text on a dark background. Screens drawn over the theme backdrop now use the theme's text color throughout.
- **Map labels are readable over radar:** town and state names are light with a dark outline in dark mode (dark with a light outline in light mode), so they stand out over any radar color.

## [2.0.1] - 2026-11-06

### Changed
- **AI replies are short and scannable.** Forecasters' notes are one headline with a High/Medium/Low confidence chip; the supporting points are behind **More**. Alert explanations are one line plus at most two things to do, and answers are one or two sentences. The "written by AI" note is a small "✦ AI · 3 min ago" (the full note is read out by TalkBack).
- The AI cards use the same card style as the rest of Today, with the ⋮ menu to move or hide them.

### Fixed
- **If it's in the app, the AI can use it.** Questions now also get trail mud, recent rain and snow on the ground, fall foliage, UV and air quality right now, sunrise and sunset, the National Weather Service's own forecast wording, each activity's best hours and what decides its score, the app's headline and 15-minute rain, frost dates, and what you've set up: your allergy score, garden (planting, harvest, frost nights, watering), heating, clothes drying, maple sap and burn days. The model is told never to say the app doesn't track something it does.

## [2.0.0] - 2026-11-06

A polish release: Today shows less, louder when it matters, and the traffic feature is gone.

### Added
- **Headline** under the temperature on what matters next: "Rain in about 20 min", "Snow from 3 PM, about 4 in", strong gusts, frost after a mild day, a big change in tomorrow's high. Written by the app, no AI. The 15-minute rain forecast it uses is about 1 KB.
- **At a glance:** air quality, UV, pollen and sunset sit as small chips under the top card; tap one for its full card. Each turns into a full card by itself when it matters (AQI over 50, UV 6 or more, high pollen).
- **Arrange Today your way:** every card has a ⋮ menu to move it, hide it (with undo) or open its settings, and Settings › Today screen lists the cards to drag into order.
- **Best time to go** on the Outlook tab: the best few hours today and tomorrow for each activity ("Best 1–4 PM · dry, 59°"), plus what decides the score. Pick your activities right on the tab.
- **Widgets in three sizes:** small (temperature), medium (adds the headline) and large (adds the next five hours), in your wallpaper's colors with a dynamic theme.
- **Welcome screen:** pick units and what you care about (outdoors, rivers & tides, garden, heating, laundry, pollen, northern lights), and the matching cards turn on.
- Saved places can be dragged into order (long-press).

### Changed
- One card style everywhere, with the title inside the card.
- Today's details (humidity, dew point, pressure, visibility…) moved into the top card behind **Details**; the sun card opens from the sunset chip.
- The hourly card hides its precipitation row when no hour has a real chance.
- Outlook is grouped into Outdoors, Home and Seasonal, and starts with four activities (hiking, mountain biking, paddling, stargazing); add more with "Choose activities".
- Trail mud is no longer a separate card: it counts in the hiking, biking and off-roading scores.
- Settings are split into "What you see" and "Data & privacy"; Backwoods mode's explanation is two lines.
- Saved places show their name, not coordinates.
- Plainer words in a few places: heating demand instead of degree days, "the app" instead of the full app name mid-sentence, the weather station's own name in the top card.
- The pollen card's "choose your allergies" prompt can be dismissed.

### Removed
- **Traffic** (the tab, its settings and its New England 511 and TomTom keys). Saved traffic keys are deleted on first start.
- The "hourly details open by default" setting (the card remembers how you left it).

## [1.9.2] - 2026-11-06

### Fixed
- **Ask about the forecast knows what the app knows.** Questions used to get only the forecast, so "when are we getting northern lights?" was answered with "the forecast doesn't cover that" right above the aurora card. Questions now also get the app's own outlooks: northern lights (Kp, best time, clouds), storm totals, wildfire smoke, air quality and pollen forecasts, the nearest river and tides, power outage and frozen pipe risk, frost and black ice, and activity scores.

## [1.9.1] - 2026-11-06

### Fixed
- **Forecasters' notes, alert explanations and questions now use your town.** For the "Current location" place, the AI was told the place was literally "Current location", so it described the whole forecast area and said it didn't know where you are. It now gets the National Weather Service's name for the spot (for example "Gray, ME"), never a nickname.
- **Shorter forecasters' notes:** at most four sentences plus a one-line confidence, keeping only what applies to your part of the area (coast, foothills or mountains). Alert explanations and answers are shorter too.
- Notes and alert explanations are now kept per place, so two places covered by the same weather office no longer share one write-up.

## [1.9.0] - 2026-11-06

AI where it's useful, and Claude as a provider.

### Added
- **Claude** as an AI provider: add an Anthropic API key in Settings › AI and pick any model on your account (Claude Opus 5.5 is suggested; Haiku costs a small fraction as much). Uses Anthropic's official SDK.
- **Forecasters' notes:** the National Weather Service forecasters' own discussion for your area, in plain words: what they expect, how confident they are and what could change. Rewritten only when they issue a new one (2–4 times a day), with a link to the original.
- **Explain** on each alert: the alert rewritten for your place, keeping its times and numbers. Only when you tap it.
- **Ask about the forecast:** a question box on Today ("Can I paint the deck Saturday?"), answered from your 48-hour and 7-day forecast.
- Each AI use has its own switch in Settings › AI, and all of them stay off until AI is set up.

### Removed
- The AI summary at the top of Today. It only restated numbers already on the screen.

### Changed
- **On by default:** power outage outlook, frozen pipe risk, black ice & frost, storm totals, wildfire smoke and rivers & tides (aurora forecast and fall foliage already were). Anyone who hasn't touched these switches gets them on; a switch you've turned off stays off. Each can still be turned off in Settings, and wildfire smoke stays off in Backwoods mode unless allowed there.

## [1.8.0] - 2026-11-06

Six new features, each with its own switch and off by default (the widget is on when you place it).

### Added
- **Home-screen widget:** temperature, conditions, high and low and the next rain for the place on your Today screen, on its sky colors (red during a warning). Updates with the app and about hourly in the background.
- **Rain starting soon:** a heads-up up to an hour before rain or snow starts, from Open-Meteo's 15-minute forecast (about 1 KB every 15 minutes), for places with notifications on. One per event, never 10 PM–6 AM. Settings › Alerts & notifications.
- **Morning briefing** in both apps: today's forecast in a few sentences at the time you pick. Mini can also **read it aloud** (key 7) with the phone's own voice.
- **Wildfire smoke** card from NOAA's HRRR smoke model, shown only when there's smoke in the forecast, with what to do (about 2 MB at most every 6 hours). Settings › Today screen.
- **Rivers & tides** card on the Outlook tab: the nearest USGS river gauge (flow, height, water temperature, rising or falling) and NOAA tide times. A measured water temperature replaces the paddling score's seasonal guess, and a fast-rising river lowers it. Settings › Outlook.
- **Storm totals** card when a big storm is coming: snow, ice and rain totals, start and end, and the heaviest hours, from the NWS forecast. Settings › Today screen.
- Each download has its own item in Backwoods mode.

### Improved
- **Future cast handover:** the model often has rain in the wrong place where the forecast begins, so rain jumped or vanished after the last radar frame. The latest radar is now carried along its measured motion and handed over to the model over two hours.

## [1.7.3] - 2026-11-06

Fixes from a full review of the code.

### Fixed
- **Canadian forecasts:** between midnight and Environment Canada's morning update, every day was dated a week ahead. Dates now count from when the forecast was issued.
- **Garden crash:** places whose last spring frost fell on Feb 29 in a leap year crashed the app when the garden or heating card was on.
- **Current conditions:** a station that stopped reporting days ago was shown as current, and stopped OpenWeatherMap (with your key) from being used. Readings over 6 hours old now give way to the forecast estimate, and the "updated" time is when it was measured.
- **Missed alerts:** while notifications were blocked, alerts were still recorded as sent, so they never appeared after you allowed them. Both apps now keep them until they can be shown. Mini also asks for permission on Android 13+.
- **Notification taps:** after rotating the phone, the app jumped back to the place and tab of an old notification. Aurora notifications now open the place they're about.
- **Traffic:** switching places while traffic was loading could show the previous place's events.
- **Removed places:** a place removed while it was refreshing could come back.
- **Saved keys:** a passing Android Keystore error could delete your saved API keys and passwords.
- **Air quality times** were an hour off in summer (AirNow reports standard time) and around daylight-saving changes (Open-Meteo).
- **Work zones:** one bad coordinate in a state's feed hid all of its work zones.
- **Mini:** a refresh for the previous place could show under the new one, "Use my location" could add the same place twice, the radar loop cancelled its own downloads on slow connections, and old cached hours showed as current.

### Improved
- **Radar:** future-cast frames are drawn off the main thread (no more pause opening Radar), and decoding the model data uses about 15 MB less memory per frame.
- **Mini on low-memory phones:** radar pictures use half the memory and at most 8 MB in all, and are freed when Android needs memory. Location asks every location source at once, so phones without Google services get a fix from GPS.
- **Less data:** no more 150-day history requests for places outside the contiguous US, and Canadian places' background alert checks go straight to Environment Canada.
- **Mini settings** are written atomically, survive a full disk without crashing, and a damaged file is kept as `settings.json.bad` instead of being overwritten.

### Security
- The F-Droid repository job installs only hash-pinned packages, gets only the secrets it needs, and can't publish to Pages itself.
- Release builds can't read the workflow's GitHub token, every APK is checked against the fixed release certificate, and a published release can only be rebuilt from its own tag.
- Work-zone feeds from the public USDOT registry can't point the app at an IP address or a local network name.

## [1.7.2] - 2026-11-06

### Changed
- **Mini looks like the main app.** It uses the main app's blue theme in light and dark, and the same soft background behind rounded cards. Current conditions sit on the main app's sky-colored card, with its weather icon, and the card turns red during a warning. Hourly and 7-day rows have weather icons, and 7-day has the same temperature range bars. Menu shortcuts are blue key badges, and alerts are marked in the main app's alert colors. Keypad navigation is unchanged.
- The weather icons, sky colors and brand colors now live in a module shared by both apps (`ui/`), so they stay in step.

### Added
- **Own F-Droid repository** on GitHub Pages, updated after every release with the same signed APKs as the GitHub releases. Add it in F-Droid with the address and fingerprint in the README (`docs/FDROID.md`).

## [1.7.1] - 2026-11-06

### Fixed
- **Backwoods mode said "Android Data Saver is on" when it wasn't.** Android reports Data Saver and a switched-off "Background data" for the app the same way, and the app took both as Data Saver. Now only a certain Data Saver is called that. For the other case the banner says what Android actually reports, with an **App data settings** shortcut and an **Ignore this** button; the same choice is in Settings › Backwoods mode.
- The list of paused items no longer writes "AI" as "ai".

### Added
- **Ready for F-Droid**: store listings in the fastlane layout, build recipes in `fdroid/`, and no Google-encrypted dependency block in the APKs. See `docs/FDROID.md`.

## [1.7.0] - 2026-11-03

### Changed
- **Northvane is now SuperAwesomeMagicalWeather**, and Northvane Mini is SuperAwesomeMagicalWeather Mini: app names, screens, notifications, release downloads and docs. It installs as an update over Northvane (same package and signing key), and your places and settings stay. On Mini's home screen the place name is now the title, since the full app name doesn't fit next to it on a flip phone.
- **A shorter, clearer README**, organized by screen with feature tables and fresh screenshots. The technical details moved to `docs/HOW-IT-WORKS.md`.

### Security
- **LAN servers can't redirect you onto the internet in plain text.** The connection used for a WeeWX station or AI server on `http://` can now only reach private-network addresses, including after a redirect, and never goes through a proxy.
- **Damaged downloads can't crash the app.** The future cast's GRIB2 decoder checks every size and bit width before allocating memory, and radar pictures are checked for size before decoding (in both apps).
- **Release workflow hardening.** Inputs are checked and passed only through environment variables (no command injection), GitHub Actions are pinned to commit hashes with Dependabot updates, and the signing key is restored only after the tests.

## [1.6.2] - 2026-11-03

### Fixed
- **Future cast haze.** Calibration was lifting the model's weakest values (below 0 dBZ: cloud, virga and the soft fringe between grid points) into pale "rain", which spread a grey-lavender haze and flattened the forecast. Those values now never become rain, and the correction is capped at ±10 dBZ. The forecast keeps the radar's rain area and colors without the haze.

## [1.6.1] - 2026-11-03

### Changed
- **Future cast calibrated to the radar.** Each model run is matched to the newest radar picture by quantile mapping (same amount of rain, same mix of light and heavy) and that correction carries through its forecast, capped at ±15 dBZ. Nothing is moved: where rain falls is still the model's forecast. The radar caption says when frames are calibrated.

## [1.6.0] - 2026-11-03

### Added
- **Northvane Mini**, a separate app for Android flip phones (Northvane-Mini APK in each release). Every action works from the d-pad, OK, soft keys and number keys, with or without a touchscreen; compact screens for current conditions, hourly, 7-day, alerts (with notifications), places (search by town or ZIP, or GPS), settings and a lightweight radar (IEM NEXRAD map pictures, ◀▶ time, ▲▼ zoom, 2468 pan).

### Fixed
- **Future cast**: uses the model's composite reflectivity, which matches the radar far better than reflectivity 1 km above ground (it was dropping rain the radar sees aloft far from the radars), takes each frame from the newest run that has published it instead of waiting for one run to cover every frame, and draws at twice the resolution so frames no longer look blocky.

## [1.5.3] - 2026-11-03

### Changed
- **Future cast from real model data.** The extrapolated "nowcast" from 1.5.2 is gone. Forecast frames now come from NOAA's HRRR model read directly from NOAA's open data: the newest run (about an hour old instead of two to three), the model's simulated radar 1 km above ground at 3 km resolution, decoded on the phone and drawn in the same colors as the past radar. Frames start right after the newest radar scan and show which run they're from. Iowa Environmental Mesonet tiles remain as a fallback.

## [1.5.2] - 2026-11-03

### Changed
- **Better future cast.** The first 90 minutes now come from a radar nowcast: Northvane measures how the rain moved over the last half hour and carries the latest radar forward, instead of jumping to the HRRR model, which often misses light rain entirely. Model frames follow beyond 90 minutes and are labeled **Model**; nowcast frames are labeled **Nowcast**.

## [1.5.1] - 2026-11-03

### Added
- **Aurora notifications**: a heads-up up to a day before the northern lights may be visible from your saved places, and another when they may be visible right now. At most once per night unless the outlook improves; overcast nights are skipped. Choose camera, horizon (default) or overhead in Settings › Today screen. Checks NOAA every 3 hours; Backwoods mode can allow or block it with the aurora forecast.

### Changed
- The power outage outlook only appears in a day's details when something raises the risk (wind, ice, snow, thunderstorms, soaked ground, heat or an NWS alert), not on quiet days.

## [1.5.0] - 2026-11-03

### Added
- **Aurora forecast** (on by default): a Today card that appears only when the northern lights may be visible from your location, from NOAA's Space Weather Prediction Center K-index forecast, darkness and cloud cover. It warns when a strong geomagnetic storm may affect GPS and satellite texting.
- **Frozen pipe risk** (off by default): in each day's details on nights near 20°F or colder, with steps to protect your pipes, including what to do if the power goes out.
- **Black ice and frost** (off by default): each morning's chance of frosty windshields and icy roads, from freezing rain, wet roads freezing, and snowmelt refreezing.
- **Maple sap runs** (off by default): an Outlook card rating freeze-thaw days for tapping, mid-January through April.
- **Burn days** (off by default): an Outlook card with good, caution and no-burn days from wind, humidity, dry spells, snow cover and NWS fire weather alerts.
- Backwoods mode can allow or block the aurora forecast (blocked by default).

## [1.4.4] - 2026-11-03

### Changed
- In an opened day of the 10-day forecast, the power outage outlook now comes after the day and night forecast text.

## [1.4.3] - 2026-11-02

### Changed
- Releases are now signed with Northvane's permanent release key, so future versions install as updates. This build is the regular `app.northvane.weather` app; earlier GitHub downloads were debug builds that install as a separate "debug" app, which you can uninstall once you've set this one up.
- Release builds are no longer shrunk with R8 until a shrunk build has been tested on a device.

## [1.4.2] - 2026-11-02

### Changed
- Backwoods mode now also turns on automatically when Android's **Data Saver** is on and you're on mobile data, even if Northvane is set to "Unrestricted data". It stays off on unmetered Wi-Fi, where Data Saver doesn't apply, and "Never" still means never.

### Fixed
- A repository test that could fail at random because the fake network recorded parallel requests unsafely.

## [1.4.1] - 2026-10-29

### Changed
- Satellite data saver is now called **Backwoods mode**.
- The power outage outlook is off by default (turn it on in Settings › Today screen).
- Northvane is now open source under the **GNU GPL v3.0 or later**.

## [1.4.0] - 2026-10-29

### Added
- **Canada**: forecasts, current conditions, hourly forecasts and public alerts from Environment and Climate Change Canada (MSC GeoMet, free and keyless) for places outside NWS coverage, including background alert notifications.
- **AI summary** on the Today screen, under current conditions: a short plain-language briefing written by your own **Ollama**, **Open WebUI**, **LibreChat** (Agents API) or **OpenAI-compatible** server from the forecast. Model picker, test button, key stored encrypted, plain HTTP allowed only on the local network and never with a key; at most one summary per forecast download (45 minutes minimum).
- **Outlook tab**: activity scores, trail mud, garden, clothes drying, heating season and fall foliage moved off the Today screen into their own tab.
- **Show stale data** (Settings › Satellite & data saver): with satellite limits on, cards and whole tabs (Radar, Traffic, Alerts, Outlook cards) whose data is over 12 hours old, or missing, are hidden unless you turn this on.
- **Location reordering** with up/down arrows in Locations.
- **Heating aggressive mode**: switch systems day by day and at night; otherwise one recommendation from the two-week average temperature.
- **Heating types**: wood stove/fireplace (no power), wood boiler/furnace, pellet stove and pellet boiler/furnace (need power).
- A few hidden Easter eggs.

### Changed
- **Settings** reorganized into pages (Appearance, Today screen, Outlook, Alerts, Radar & traffic, Satellite & data saver, Data sources, AI summary, About) with dropdowns; satellite options are grouped (Forecast & alerts, Extras, Maps) with one switch per group and an expandable list.
- **Garden**: one card listing each plant with its current planting step and harvest outlook, instead of separate planting and harvest cards.
- **Fall foliage** shows only while leaves are changing.
- **Pollen** card appears only when a Google Pollen API key is set.
- **Trail mud** and **clothes drying** are now off by default.
- Activity scores and trail mud no longer appear in the daily forecast details (they're on the Outlook tab); the outage panel stays.

### Fixed
- Environment Canada sometimes reports a wind chill on mild days; it's now only used at 10°C or colder.

## [1.3.0] - 2026-10-29

### Added
- **Garden** (off by default): choose what you're growing (30 vegetables, herbs, fruit and flowers) and how (start seeds indoors, buy transplants, sow outdoors). A **planting** card shows when to start seeds indoors, harden off, and plant out or sow, timed to your local frost dates (from 30 years of NOAA daily lows) and confirmed against the forecast: no frost below each crop's limit in the coming nights, and warm enough soil. A **harvest** card shows when crops should be ready, what to pick or cover before frost, and which crops get sweeter after a frost. Garlic gets a fall planting reminder. Each card appears only in season. Optional extras: frost & freeze notifications (even with advisories off), watering advice, soil readiness and estimated soil temperature, and growing degree days.
- **Clothes drying**: the best line-drying window for the next two days with an estimated drying time, a 7-day ranking, and never below freezing. Tap "My laundry is out" to get a notification before rain or thunder (and evening dew).
- **Heating season** (off by default): list your heat sources and the outdoor temperatures you use each in. The card shows which system to run each day this week, heating degree days, and seasonal chores timed to your climate: fuel pre-buys, seasoned wood, next year's wood stacking, pellets, service and chimney sweeps, cold-snap tank checks, pipes and heat-pump care.
- **Winter activities**, shown only with confirmed snow on the ground: downhill skiing (powder days, wind holds, icy surfaces), cross-country skiing (with kick-wax suggestions), snowshoeing, snowmobiling, and ice fishing once lakes have likely frozen solid (with an estimated ice thickness and safety guidance).
- **Swimming** in summer and **hunting** during fall and spring turkey seasons.
- **Outage preparation**: tap a High or Very high outage risk for steps to get ready, including which of your heat sources need power.

### Changed
- Hiking, camping and mountain biking become **winter hiking**, **winter camping** and **fat biking** in winter, with winter gear advice; paddling and off-roading hide while there's snowpack.
- The hourly card shows just temperature and precipitation by default; tap it for everything else. It remembers your choice.
- The power outage panel now comes after the activity scores in each day's details.
- The personal allergy forecast moved into the pollen card and appears only when pollen data is available.

## [1.2.0] - 2026-10-29

### Added
- **Personal allergy score**: pick your allergens (birch, oak, maple, grass, ragweed, outdoor mold, air pollution and more) and how strongly you react; get a daily 0–100 score with the main culprits and tips. Pollen comes from the Google Pollen API (plant-level where reported), mold is estimated from season, humidity, rain and leaf litter, and rain, dry wind, thunderstorms and poor air quality adjust the score.
- **Air quality (AQI)** card: EPA AirNow monitors and forecasts with your free key, otherwise Open-Meteo's CAMS model (no key).
- **UV index** card: EPA's hourly UV forecast for your ZIP code (no key), with today's peak and sun-protection advice.
- **Themes**: 7 static themes (Northvane, Harbor, Evergreen, Maple, Lupine, Aurora, Driftwood), 2 weather themes that change with conditions (Live sky, Temperature), and a Custom theme with your accent color and a gradient or your own photo as the background.
- **Traffic tab** (can be turned off): work zones from state DOT WZDx feeds found through USDOT's registry (no key; NH/VT/ME publish one), crashes and closures from New England 511 (free key), and an optional live speed layer from TomTom (your key; free tier explained in Settings).

### Changed
- Paddling scores 0 when it has been below freezing long enough for lakes to ice over or rivers to carry ice, and stays there until spring ice-out; shore ice lowers the score earlier.

## [1.1.0] - 2026-10-29

### Added
- **Outdoor outlook**: daily 0–100 scores with reasons and recommendations for hiking, camping (overnight), off-roading, mountain biking, paddling and stargazing (cloud cover and moon phase). Choose which activities to show.
- **Trail mud** level from a water-balance model over observed NOAA (ACIS) rain and temperatures, including spring thaw / mud season, snowmelt and frozen ground.
- **Fall foliage** estimate: color stage, estimated peak, this year's shift from observed temperatures, and leaf-stripping wind/rain days.
- **Pollen** forecast from the Google Pollen API with your own key, with the cost explained in Settings (5,000 free requests/month; at most one request per place every 6 hours).
- **Satellite imagery** on the radar map (GOES visible/infrared/water vapor from NOAA nowCOAST) and a pin for the selected location.
- **Location nicknames** and **per-location alert notifications**.
- The Today screen turns **red while an NWS warning is in effect** (watches, advisories and statements unchanged).
- Satellite settings for recent weather history, pollen and satellite imagery.

### Changed
- The hourly forecast is one tall card with every value (feels-like, precipitation chance and amount, wind, gusts, humidity, dew point, clouds) instead of switchable chips.
- WeeWX stations now have a position and radius and serve every saved place within it, instead of being paired with one location (existing pairings keep working until edited).
- The power outage outlook is season-aware: leaf cover follows estimated leaf-out and fall foliage for the location, frozen ground lowers uprooting risk and thawing ground raises it.

## [1.0.0] - 2026-10-29

First release.

### Weather
- Current conditions, 48-hour hourly forecast, 7-day daily forecast from the National Weather Service, with no API key.
- Real numbers in forecasts: gusts, wind direction, rain/snow/ice amounts, humidity, cloud cover, feels-like and thunder chance (NWS gridpoint data).
- Optional power outage outlook per day, tuned for New England (gusts with leaf-on season, ice, wet snow, saturated ground, thunderstorms, NWS alerts).
- Sun card with the sun's path, time to sunrise/sunset, day length and change since yesterday.
- Animated radar: NOAA MRMS (or NEXRAD via the Iowa Environmental Mesonet) plus HRRR model future cast.

### Sources
- WeeWX station support (Northvane JSON template, `realtime.txt`, `clientraw.txt`) that overrides current conditions for a linked location.
- Optional OpenWeatherMap fallback using your own API key, stored encrypted.

### Alerts
- Background NWS watch/warning/advisory notifications per saved location, with separate channels and a test notification button.

### Satellite
- Opts in to Android 16+ constrained satellite networks (T-Satellite and similar).
- Per-feature control over what is allowed over satellite, with typical data sizes.

### Privacy and security
- HTTPS-only for all built-in services; plain HTTP only for local-network WeeWX servers, never with credentials.
- Keystore-encrypted secrets, no backups, no analytics or trackers.
- Precise or approximate location, foreground only.
