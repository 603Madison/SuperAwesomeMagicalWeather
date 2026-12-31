# SuperAwesomeMagicalWeather — Server & Web API

The podman-hosted web app (`web/`, served by `server/`) mirrors the standalone mobile app:
the server talks to the **same keyless public APIs** the mobile app uses (NOAA/NWS primary,
Open-Meteo for geocoding/nowcast/air-quality, SWPC aurora, IEM/MRMS radar) and the SPA renders
the mobile look (Lexend, brand palette, code-drawn weather icons, sky-gradient hero).

Design choices that differ from SuperAwesomeMagicalMusic/Health, deliberately:

- **No accounts, no sessions.** Weather is public; the mobile standalone app needs no login.
  All personalization (units, theme, saved places, card order) lives in browser `localStorage`.
  Optional API keys (OpenWeatherMap, AirNow) come from **server environment**, never the browser.
- **Everything metric.** The mobile app stores metric internally and formats at render
  (`core/.../model/Units.kt`); the web app does the same in `web/src/lib/units.ts`. The server
  output is the web's only source, so JSON is metric-only (°C, km/h, mm, hPa, km).
- **Server-side caching** mirrors the mobile refresh throttles
  (`shared/.../data/WeatherService.kt`): full forecast 10 min, current 10 min, alerts 5 min,
  nowcast 5 min, air 30 min, aurora 3 h, geocoding 1 day. Cache keyed by rounded lat/lon (4
  decimals, like `GeoPoint.nwsKey()`). An upstream failure answers from cache while the value is
  under 24 h old — the same "show the last good snapshot" rule the mobile repo follows — and a
  never-cached key still surfaces the error.

## Conventions

- Base URL: same origin. API under `/api/*`. JSON only. Errors:
  `{"error": "<code>", "message": "<human sentence>"}` with a fitting status
  (400 bad params, 404 `no_coverage`, 429 `rate_limited`, 502 `upstream`, 504 `upstream_timeout`).
- Rate limits: an in-memory token bucket per client address (an IPv6 address counts by its /64):
  `SAMW_RATE_LIMIT_PER_MIN` requests a minute to `/api/` (default 300, also the burst; a page load
  is ~15 calls), plus stricter budgets for `/api/field` (`SAMW_FIELD_RATE_LIMIT_PER_MIN`, 60 a
  minute, burst 120) and `/api/pollen` (`SAMW_POLLEN_RATE_LIMIT_PER_HOUR`, 30 an hour). Past one:
  `429 {"error":"rate_limited"}` with `Retry-After` seconds. `/api/health` is never limited. The
  client address is the TCP peer, or with `SAMW_TRUST_PROXY` the entry the proxy appended to
  `X-Forwarded-For` (the last one); nothing about it is stored.
- Concurrent requests for the same uncached thing share one upstream call; the cache holds at
  most 20,000 entries (expired first, then the oldest).
- All timestamps: ISO-8601 local wall time **without** offset when tied to the place's time zone
  (e.g. `"2026-12-18T21:00"`) plus a `"timeZone": "America/Chicago"` field on envelope objects;
  absolute instants use full ISO-8601 with offset.
- `lat`/`lon` query params required on every weather endpoint, 4 decimal places max.
- Upstream NWS requests send `Accept: application/geo+json` and
  `User-Agent: SuperAwesomeMagicalWeather/<version> (https://github.com/603Madison/SuperAwesomeMagicalWeather)`
  with one 1.5 s retry on 5xx, exactly like `core/.../nws/NwsClient.kt`.

## Icons and conditions

NWS icon URLs (`/icons/land/{day|night}/{code}[,{pop}][/{code2}[,{pop}]]`) are parsed server-side
into a structured form so the SPA can draw its own icons (the mobile `ui/.../WeatherIcon.kt` set):

```json
"icon": { "isDay": true, "codes": [ {"code": "few", "pop": 30}, {"code": "sct", "pop": 50} ] }
```

`code` is the raw NWS code (`skc, few, sct, bkn, ovc, wind_s/m/l, snow, rain_snow, rain_sleet,
snow_sleet, fzra, rain, rain_showers, rain_showers_hi, tsra, tsra_sct, tsra_hi, tornado,
hurricane, tropical_storm, dust, smoke, haze, hot, cold, blizzard, fog`).

A `condition` string is also given, the higher-rank of the codes, one of:
`tornado, hurricane, tropical_storm, blizzard, thunderstorm, snow, wintry_mix, rain, showers, fog,
haze, smoke, dust, wind, cloudy, mostly_cloudy, mostly_clear, clear, hot, cold, unknown`.
It drives the hero sky gradient (same mapping as `ui/.../WeatherColors.kt`).

## Endpoints

### GET /api/health
`{"status":"ok","version":"1.x.y","uptimeSeconds":123}` — used by the container healthcheck.

### GET /api/meta
`{"version":"...","keys":{"owm":false,"airnow":false}}` — what the SPA shows in the sources footer.

### GET /api/geo/search?q=berlin
Proxies `https://geocoding-api.open-meteo.com/v1/search?name=&count=10&language=en&format=json`.
US/CA results sorted first (as mobile desktop/wear/mini do).
→ `{"results":[{"name":"Berlin","admin1":"Ohio","country":"United States","countryCode":"US","lat":40.56,"lon":-81.83}]}`
Also accepts `"lat, lon"` as `q` (returns a single coordinate result, like mobile).

### GET /api/place?lat=&lon=
Proxies `https://api.weather.gov/points/{lat},{lon}`.
→ `{"covered":true,"timeZone":"America/New_York","city":"Athens, GA","state":"GA","gridId":"TAH",
"gridX":53,"gridY":83,"radarStation":"KTLX"}`
404 `no_coverage` outside NWS territory (unless `SAMW_OWM_KEY` is set — then `covered:false` with
OpenWeatherMap used as fallback source).

### GET /api/current?lat=&lon=
Latest station observation (`/stations/{id}/observations/latest`, first 5 stations tried, like
`NwsParsers.parseObservation` + `JsonExt.quant`), falling back to the first hourly forecast period
(the mobile "estimate"). With `SAMW_WEEWX_URL` set **and** the station's location
(`SAMW_WEEWX_LAT`/`SAMW_WEEWX_LON`), places within `SAMW_WEEWX_RADIUS_KM` (default 8, the mobile
`WeeWxStation.DEFAULT_RADIUS_KM`) try the station first, and when it answers fresh JSON it wins —
the same order as the mobile repo's `chooseCurrent` (WeeWX > fresh NWS observation > OWM > hourly
estimate). Without a location the station is never used: the server can't tell which places it
describes, and one backyard's readings must not answer for every place anyone looks up. The
station's reading is cached once (2 min), whichever nearby place asked:
→ `{"source":"weewx"|"observation"|"hourly_estimate",...}` — `weewx` results carry the configured
station name (`SAMW_WEEWX_NAME`, default "My WeeWX station") and the green-dot badge the app
shows. Any WeeWX problem (timeout, bad credentials, stale beyond `SAMW_WEEWX_MAX_AGE_MIN`) falls
back to NWS silently, exactly like the mobile app: a dead home station never breaks the page.
WeeWX responses are cached 2 min (home-lab refresh), everything else as the section throttles fix.
The station URL speaks the same three formats the mobile client auto-detects: the repo's `weewx/`
skin JSON (`northvane_format` key), clientraw.txt, and Cumulus realtime.txt — parsers ported
verbatim from `core/.../weewx/WeeWxParsers.kt` (units are already metric in the skin; clientraw
and realtime decode per that file).
→ `{"source":"observation"|"hourly_estimate","timeZone":"...","observedAt":"2026-12-18T20:53:00-05:00",
"stationName":"Athens Ben Epps Airport","text":"Mostly Cloudy","icon":{...},"condition":"mostly_cloudy",
"temperatureC":7.2,"feelsLikeC":4.1,"humidity":0.62,"dewpointC":0.4,"windSpeedKph":19.3,
"windGustKph":33.0,"windDirection":290,"pressureHpa":1021.3,"visibilityKm":16.1,"precipitationMm":0.0,
"isNight":true}`
Fields are null when the upstream object is missing/unreported. Unit codes `wmoUnit:*`/`wmoUnit:kg_m-3`
converted to metric; `°F`→°C, `km_h-1` kept, `m_s-1`→km/h, `Pa`→hPa, `m`→km, `percent`→fraction.

### GET /api/forecast?lat=&lon=
One call returning both, since NWS drives them from the same place:
- hourly: `{forecastHourly}` periods, up to 36, enriched with `/gridpoints/{gridId}/{x},{y}`
  series (apparentTemperature, skyCover, quantitativePrecipitation, snowfallAmount,
  iceAccumulation, probabilityOfThunder), joined on `validTime` intervals like `GridData.kt`.
- daily: `{forecast}` periods, night+day pairs merged into one entry.
- `past` (optional): add `&past=N` (1..48) and the response gains a `past` array — the last N
  complete hours before now, oldest first, from Open-Meteo's hourly analysis
  (`https://api.open-meteo.com/v1/forecast?...&hourly=...,precipitation,snowfall,rain,showers,...&past_days=2&forecast_days=1`).
  `rainMm` is Open-Meteo's `rain` + `showers` (liquid only), not precipitation minus snow. This powers the
  web storm-card's post-storm recap; it is model analysis (an estimate of what fell), not a
  station log — ACIS `/api/history` stays the source of truth for daily totals. Absent from
  responses without the param. Cached separately from the plain forecast.
  Entry: `{start,temperatureC,precipMm,snowCm,rainMm,windSpeedKph,windGustKph,windDirection,humidity,skyCover,condition}`.

→
```json
{"timeZone":"America/New_York",
 "hourly":[{"start":"2026-12-18T21:00","isDay":false,"text":"Mostly Cloudy","icon":{...},
   "condition":"mostly_cloudy","temperatureC":6.8,"feelsLikeC":3.9,"precipProb":12,
   "precipMm":0.0,"snowCm":0.0,"iceMm":0.0,"windSpeedKph":17.7,"windGustKph":27.8,
   "windDirection":285,"humidity":0.66,"dewpointC":1.2,"skyCover":0.62,"thunderProb":null}],
 "daily":[{"date":"2026-12-18","sunrise":"2026-12-18T07:24","sunset":"2026-12-18T17:19",
   "highC":9.4,"lowC":1.1,"pop":40,"precipMm":1.2,"snowCm":0.0,"iceMm":0.0,
   "maxGustKph":46.3,"thunderProb":30,"humidityRange":[0.55,0.92],"cloudRange":[0.1,0.8],
   "day":{"text":"...","icon":{...},"condition":"rain","windSpeedKph":24.1,"windGustKph":38.9,"windDirection":180,"precipMm":1.1},
   "night":{"text":"...","icon":{...},"condition":"cloudy","windSpeedKph":11.2,"windGustKph":20.4,"windDirection":300,"precipMm":0.1}}]}
```
Daily `maxGustKph`, `thunderProb`, `humidityRange` and `cloudRange` come from the day's hourly
periods and grid series (the mobile 7-day expander shows gusts, thunder, humidity range and cloud
cover — same numbers, web layout). `windMaxKph` (sustained max, from the same sources) is added
for the ported `OutageEstimator`, which scores gusts and sustained wind separately.
`day` or `night` is null when NWS didn't issue that half in the
window (tonight's entry after sunset is night-only, like the app's "Tonight" period).
Sunrise/sunset come from Open-Meteo (`https://api.open-meteo.com/v1/forecast?daily=sunrise,sunset`)
for the place's time zone — keyless, already in the mobile app's API family.

### GET /api/alerts?lat=&lon=
Proxies `https://api.weather.gov/alerts/active?point={lat},{lon}`, `messageType == "Actual"` only.
→ `{"source":"nws","alerts":[{"id":"https://api.weather.gov/alerts/urn:weather:alert:...","event":"Winter Storm Warning",
"headline":"...","description":"...","instruction":"...","severity":"Severe","urgency":"Expected",
"certainty":"Likely","sent":"...","effective":"...","onset":"...","expires":"...","ends":null,
"areaDesc":"...","senderName":"NWS Peachtree City","geometry":{GeoJSON polygon}}]}`

**Backup source.** When weather.gov fails on its side (5xx, timeout, connection trouble, an
unreadable answer — not a 4xx, which stays 404 `no_coverage`), the Iowa Environmental Mesonet's
copy of the NWS VTEC events answers instead, and `source` is `"iem"`:
`https://mesonet.agron.iastate.edu/json/vtec_events_bypoint.php?lat=&lon=&sdate=<today−3 d>&edate=<today+2 d>`
(UTC dates). Only events whose `expire` is still ahead are kept (a cancelled or upgraded event
comes back already expired), one per event (wfo + phenomena + significance + event id; the feed
repeats an event per zone, gathered into `areaDesc`). Mapping: `id` `"iem:GYX.HW.W.3"`, `event`
the IEM name ("High Wind Warning"; W/A/Y/S = warning/watch/advisory/statement), `onset`/`effective`/`sent`
= `issue`, `ends`/`expires` = `expire`, `senderName` `"NWS GYX"`, `severity`/`urgency`/`certainty`/
`instruction`/`geometry` null, and a `description` saying it's IEM's copy because weather.gov isn't
answering, with the full-text link (`https://mesonet.agron.iastate.edu` + the feed's relative
`/vtec/...` path; anything else is dropped). IEM answers are cached 2 min, so weather.gov is
asked again soon. When both fail the answer is the error (502/504) — never an empty list; a stale
list is served only within 15 min of its expiry.
The SPA colors by `event` class exactly like `AlertsScreen.kt`: warning `#D32F2F`, watch `#EF6C00`,
advisory `#E0A800`, statement `#1E88E5`, other `#607D8B`.

### GET /api/nowcast?lat=&lon=
Proxies `https://api.open-meteo.com/v1/forecast?latitude=%.3f&longitude=%.3f&minutely_15=precipitation,snowfall&forecast_minutely_15=8&timeformat=unixtime`.
→ `{"time":[1766102400,...],"precipMm":[0.0,0.1,...],"snowCm":[0,...]}`
The SPA derives the mobile's "Rain in about 20 min" headline client-side (`Headline.kt` rules:
first step ≥ 0.1 mm within 2 h starts it; already-wet steps yield "… ending around 4 PM" /
"continuing for the next two hours").

### GET /api/air?lat=&lon=
CAMS (`https://air-quality-api.open-meteo.com/v1/air-quality?current=us_aqi,us_aqi_pm2_5,us_aqi_ozone,uv_index&hourly=us_aqi,uv_index&forecast_days=5&timezone=auto`).
With `SAMW_AIRNOW_KEY` set, AirNow observations/forecasts replace current/daily (best of both).
→ `{"source":"cams"|"airnow","timeZone":"...","current":{"time":"...","usAqi":38,"pm25Aqi":35,
"ozoneAqi":38,"uvIndex":2.1},"daily":[{"date":"2026-12-18","usAqi":55}...],
"hourly":{"time":["..."],"usAqi":[...],"uvIndex":[...]}}`

### GET /api/aurora
Proxies `https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json`.
→ `{"bands":[{"timeTag":"2026-12-18T21:00Z","kp":5.3,"kind":"forecast"|"observed"|"estimated"}]}`

### GET /api/history?lat=&lon=&days=7
Gridded observed history (mobile `core/.../history/AcisClient.kt`): POST
`https://data.rcc-acis.org/GridData` `{"loc":"lon,lat","sdate":"...","edate":"...","elems":"maxt,mint,pcpn,snow","grid":"1","meta":["name","ll"]}`.
°F→°C, inches→mm, snow inches→cm; `-999`→null; the in-progress day is included. `days` defaults
to 7, clamped to 1..90 (the Outlook cards' frost/GDD approximations ask for ~60).
→ `{"meta":{"name":"ATHENS 5 N","lon":-83.38,"lat":33.96},"days":[{"date":"2026-12-18","maxTC":12.2,"minTC":1.1,"precipMm":0.0,"snowCm":0.0},...]}`
Powers "Did it rain?" (forecast vs observed) and the outlook ports' recent weather. Cache 1 h.

### GET /api/tides?lat=&lon=
NOAA CO-OPS (mobile `core/.../water/Water.kt`): nearest station
`https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/tidepredstations.json?lat=&lon=&radius=25`,
then `.../api/prod/datagetter?product=predictions&application=SuperAwesomeMagicalWeather&station=&begin_date=+HHmm&range=61&interval=hilo&datum=MLLW&units=metric&time_zone=gmt&format=json`
and `product=water_temperature&date=latest`. No station within 25 km → `{"station":null}`.
→ `{"station":{"id":"9414283","name":"The Battery, NY","distanceKm":3.2},"waterTempC":12.4,"events":[{"t":"2026-12-18T23:54:00Z","type":"high"|"low","heightM":2.31},...]}`
The SPA formats heights/temperatures by unit and finds next/last. Cache 1 h.

### GET /api/rivers?lat=&lon=
USGS (mobile `Water.kt`): `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=json&bbox={minlon},{minlat},{maxlon},{maxlat}&parameter_code=00060,00065,00010&limit=200`
(bbox ~25 km; 00010 = water temp °C), names via `.../monitoring-locations/items?f=json&id={site}`;
6-hour stage change via `.../collections/continuous/items?f=json&monitoring_location_id=&parameter_code=00065&time=PT6H&properties=time,value&skipGeometry=true&limit=100`
for the nearest two gages. Sorted by distance, max 6.
→ `{"gages":[{"id":"02215000","name":"HICKEY RUN AT ATHENS","distanceKm":4.1,"stageM":1.82,"stageChange6hM":0.05,"dischargeCms":3.4,"waterTempC":8.9,"observedAt":"2026-12-18T22:45:00Z"},...]}`
Cache 1 h.

### GET /api/outages?lat=&lon=&town=
Utility outage counts for the storm card's live row (the owner: "% and number of people out of
power in your town"). No official keyless API exists, so the server reads the same public feed
the utility's own map polls — today Eversource's stats servlet (`https://in.eversource.com/PowerPortalRestServlet/getStats?format=json`,
override with `SAMW_EVERSOURCE_OUTAGES_URL`), fetched with browser-like headers. The parser is
schema-tolerant (recursive name+count scan); any miss, block or non-territory place answers
`{"supported":false,"note":"..."}` with a 200 — the UI simply drops the row. A `town` the feed
doesn't list is `supported:false` too (with `nearby` filled), never the utility-wide total; when
a region and its own sub-region both match, only the most specific counts.
→ `{"supported":true,"utility":"Eversource","town":"Barrington","customersOut":12,"customersTotal":9600,"percent":0.13,"regions":[{"name":"Barrington","customersOut":12,"customersTotal":9600}],"nearby":[{"name":"Portsmouth","customersOut":340,"customersTotal":41000}],"note":null,"fetchedAt":"2026-12-28T01:00:00Z"}`
The feed is read once per 5 min for everybody (one cache entry; a failed read is retried after
1 min); the town is picked out per request and never becomes part of a cache key.

### GET /api/pollen?lat=&lon=
Only with `SAMW_POLLEN_KEY` (Google Pollen, header `X-Goog-Api-Key`):
`https://pollen.googleapis.com/v1/forecast:lookup?location.latitude=%.2f&location.longitude=%.2f&days=5&languageCode=en&plantsDescription=false`.
Without a key: `{"available":false}` (200 — the SPA hides pollen silently).
→ `{"available":true,"days":[{"date":"2026-12-18","types":[{"code":"TREE","displayName":"Tree","index":4.2,"category":"High"}...]}...], "treeIndex":4.2,"grassIndex":1.0,"weedIndex":0.5}`
(daily max per type; `treeIndex` etc. today, null when absent). Cache 6 h per ~1 km cell: the
place is rounded to 2 decimals for the cache key and the Google request.

### GET /api/radar/times — past frames, future cast & satellite
Radar needs no server proxy for tiles (plain slippy PNGs the browser fetches itself), but the SPA
needs the frame clock. Past: the 24 most recent 5-minute-aligned IEM NEXRAD composites.
→ `{"base":"https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0",
"frames":[{"epochMs":1766103000000,"layer":"nexrad-n0q-900913-m05m","label":"20:50"},...]}`
IEM's layer naming (as the mobile `radar/Radar.kt` uses): the plain `nexrad-n0q-900913` for :00
frames, `…-mNNm` (trailing `m`) for the other 5-minute ticks. `label` is UTC `HH:MM`; the SPA
formats frame times itself from `epochMs`. The latest frame may lag a few minutes; the client
walks back until tiles load (IEM keeps ~24 h).

Plus HRRR future-cast frames from IEM's pre-rendered tiles (the mobile app decodes GRIB2 itself;
the web uses IEM's identical renderings):
run metadata `GET https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_1080.json` →
`model_init_utc`; frames at 15-minute offsets 15..180 (3 h), layer
`hrrr::REFD-F{offset:0004}-{yyyyMMddHHmm of init}`, `epochMs = init + offset`, up to 12 future frames.
If the run metadata is unreachable, `future` is `[]` (the SPA just loses the forecast tail).
→ `..."future":[{"epochMs":...,"layer":"hrrr::REFD-F0015-202612182100","label":"21:15","isForecast":true},...],"maxZoom":7}`
The full tile URL the SPA builds is `{base}/{layer}/{z}/{x}/{y}.png` for past and future alike.
Cache 10 min. (Satellite underlay is deliberately not in this release: nowCOAST WMS would add a
second external tile host to the CSP; IEM tiles cover what the web radar needs.)

### Notifications (Web Push) — the one stored exception
The server keeps no visitor data, with exactly one opt-in exception: browser push subscriptions,
so it can say "there's a warning over Barnington" while no tab is open. Stored in
`$SAMW_DATA_DIR/subscriptions.json` (file mode 600, atomic rewrite): the push endpoint + keys,
the place (name, lat, lon) the subscription watches, the notification preferences, and the
subscription's own random read token. No IP addresses, no history beyond a bounded set of dedup
keys per subscription; deleting the file (or `podman rm` the volume) erases everything, and the
web's Settings › Notifications toggle unsubscribes cleanly. This is deliberate and documented
here because it is the one place the app bends its own rule (the mobile app keeps comparable
state in WorkManager).

- `GET /api/notify/vapid` → `{"publicKey":"<base64url P-256 raw point>"}`. The key pair is
  generated once into `$SAMW_DATA_DIR/vapid.json` (0600).
- `POST /api/notify/subscribe` `{"endpoint","p256dh","auth","name":null,"place":{"lat","lon",
  "name"},"prefs":{"warning":true,"watch":true,"advisory":false,"statement":false,
  "rainSoon":true,"tonight":false}}` → `201 {"token"}` (returned once; upsert by endpoint).
  Body size capped at 4 KB; the endpoint must be an https URL on port 443 of a browser push
  service — `fcm.googleapis.com`, `android.googleapis.com`, `updates.push.services.mozilla.com`,
  `push.services.mozilla.com`, `web.push.apple.com` (or their subdomains), or
  `*.notify.windows.com` — anything else is a 400, since the server POSTs to it.
  p256dh/auth are base64url of 65/16 bytes. At most `SAMW_MAX_SUBSCRIPTIONS` (500) are kept: a new
  endpoint past that gets `503 subscriptions_full` (a known endpoint can always update itself).
  `SAMW_SUBSCRIBE_RATE_LIMIT_PER_HOUR` (30) subscribes per client address an hour, then 429.
- `POST /api/notify/unsubscribe` `{"endpoint"}` → `204`. The endpoint is itself the secret.
- `POST /api/notify/test`, header `X-SAMW-Push-Token: <token>`, empty body: queues
  `{"kind":"test","title":"SuperAwesomeMagicalWeather: it works","body":"Notifications from this
  server reach this browser.","url":"/today?lat=…&lon=…&name=…","threadId":"samw-test"}` for that
  subscription and pokes its push endpoint. `202` sent (the push service took it); `401` unknown
  token (or the push service says the subscription is gone); `429` more than about one a minute
  per token (`Retry-After`); `502` the push service didn't take it.
- `GET /api/notify/pending`, header `X-SAMW-Push-Token: <token>` → `{"items":[{"id","kind":
  "alert"|"rain"|"tonight"|"test","title","body","url","time","threadId"}]}` — the subscription's unread
  queue (≤12 items, ≤12 h old; fetching marks them read). `alert` items carry NWS text; `rain` and
  `tonight` carry only the trigger (the app composes their wording from live data, reusing its
  own headline/tonight logic, so text never disagrees with the page). Every item's `url` is the
  subscription's place, `/today?lat=<4 decimals>&lon=<4 decimals>&name=<percent-encoded>` (no
  `name` when the place has none), which the service worker reads to compose rain/tonight text.
- Scheduler, every 5 min: for each distinct rounded place, active alerts (shared cache) matched
  against each subscription's category prefs, and `rainSoon` from the nowcast endpoint (≥0.1 mm
  in the next 30 min, once per hour block). `tonight` fires on the first tick at or after 19:15
  place-local (until 23:00) that hasn't sent that day; the date is stored with the subscription,
  so a restart doesn't send it twice. A failed alert check (both sources down) plans nothing — it
  is never read as "no alerts". Alerts dedup by their VTEC event (office, phenomenon,
  significance, number) when they have one, so a switch between weather.gov and the IEM backup,
  or weather.gov's routine updates of an event, doesn't notify twice; otherwise by id. Other
  events dedup by (subscription, kind, threadId-or-day). At most 100 places are checked per tick
  (the window rotates past that). Pokes go only to allowlisted push services (above); a stored
  subscription from before the allowlist that isn't on it is dropped. Each queued event triggers one VAPID
  POST to the push endpoint with an empty body — a poke; the service worker does the fetch.
  Push 404/410 removes the subscription; other failures retry at most 2 more ticks. No upstream
  calls beyond the cached ones. The VAPID `sub` claim is `SAMW_VAPID_SUBJECT` (a `mailto:` or
  `https:` URL; default `https://github.com/603Madison/SuperAwesomeMagicalWeather` — Apple's push
  service rejects `mailto:` addresses at `localhost`).

### GET /api/field — gridded weather layers (windy-style)
Serves coarse scalar fields for the radar page's optional overlays. Backed by
`https://api.open-meteo.com/v1/forecast` with comma-separated multi-point coordinates (the same
keyless API family the nowcast already uses); the server samples a lattice over the requested
bounding box and returns it row-major from the northern edge.

Params: `var` one of `wind`, `gusts`, `temp`, `rh`, `pressure`, `clouds`;
`bbox=minLon,minLat,maxLon,maxLat` (finite, within lon ±180 / lat ±90, min < max, at most 60°
wide — otherwise 400; the server widens it outward to the quarter-degree grid, samples that box and
answers with it in `bbox`, so requests sharing a cache entry all get the box that was sampled);
`hoursAhead` 0..120 (default 0 — which forecast hour to read); `res` grid width 8..24
(default 18; the lattice is res × round(res·latSpan/lonSpan·aspect-corrected), ≤400 points).

→ `{"var":"wind","units":"km/h","nx":18,"ny":12,"bbox":[-72.5,41.2,-70.6,43.4],
"hoursAhead":0,"values":[43.1,...],"directions":[230,...]|null,"min":8.2,"max":61.4,
"source":"open-meteo"}`

- `directions` (wind from, degrees) only for `wind`; `units`: km/h (wind/gusts), °C (temp), %
  (rh/clouds), hPa (pressure). Values stay metric; the SPA formats per its unit setting.
- 400 `bad_request` on unknown var / malformed bbox; clamped `res` and `hoursAhead`.
- Cache 15 min keyed by var + rounded bbox + hoursAhead bucket. No new CSP hosts: browsers only
  ever talk to the server.
- The SPA renders these as an `L.imageOverlay` canvas (bilinear-upscaled, per-variable color
  ramp) under the reflectivity, plus a direction-arrow quiver for `wind`; palette legends live
  client-side (`web/src/lib/layerColors.ts`), mirroring the dBZ legend's card style.

## Environment variables (server)

| Variable | Default | Meaning |
|---|---|---|
| `SAMW_DATA_DIR` | `/data` | The push identity (`vapid.json`) and subscriptions (`subscriptions.json`); nothing else is persisted |
| `SAMW_HOST` | `0.0.0.0` | Bind address |
| `SAMW_PORT` | `8080` | HTTP port |
| `SAMW_TRUST_PROXY` | unset | Honor `X-Forwarded-*` behind a reverse proxy (client address for rate limits = the last `X-Forwarded-For` entry; HSTS from the forwarded scheme). Leave unset when the server is reachable directly |
| `SAMW_RATE_LIMIT_PER_MIN` | `300` | `/api/` requests per client a minute (also the burst); `0` = off |
| `SAMW_FIELD_RATE_LIMIT_PER_MIN` | `60` | `/api/field` per client a minute (burst twice that); `0` = off |
| `SAMW_POLLEN_RATE_LIMIT_PER_HOUR` | `30` | `/api/pollen` per client an hour; `0` = off |
| `SAMW_SUBSCRIBE_RATE_LIMIT_PER_HOUR` | `30` | `POST /api/notify/subscribe` per client an hour; `0` = off |
| `SAMW_MAX_SUBSCRIPTIONS` | `500` | Push subscriptions kept at most |
| `SAMW_VAPID_SUBJECT` | `https://github.com/603Madison/SuperAwesomeMagicalWeather` | VAPID contact (`mailto:` with a real domain, or `https:`); invalid values fall back to the default |
| `SAMW_PUBLIC_URL` | unset | Shown in logs at startup |
| `SAMW_OWM_KEY` | unset | OpenWeatherMap key → fallback source outside NWS coverage (mobile parity) |
| `SAMW_AIRNOW_KEY` | unset | AirNow API key → preferred air-quality source |
| `SAMW_POLLEN_KEY` | unset | Google Pollen key → the Outlook pollen card (hidden without it) |
| `SAMW_EVERSOURCE_OUTAGES_URL` | Eversource stats servlet | Override for `/api/outages` when the utility moves its feed |
| `SAMW_WEEWX_URL` | unset | WeeWX / weather-station URL → preferred current-conditions source (mobile parity) |
| `SAMW_WEEWX_AUTH` | `none` | `none` \| `basic` \| `bearer` \| `header` (same modes as the mobile client) |
| `SAMW_WEEWX_USER`, `SAMW_WEEWX_SECRET`, `SAMW_WEEWX_HEADER` | unset | Credentials, and the header name for `header` auth |
| `SAMW_WEEWX_NAME` | `My WeeWX station` | Station label shown in the source badge and footer |
| `SAMW_WEEWX_MAX_AGE_MIN` | `30` | Freshness limit before the station is ignored (like the mobile check) |
| `SAMW_WEEWX_LAT`, `SAMW_WEEWX_LON` | unset | The station's location. Required for the station to be used at all |
| `SAMW_WEEWX_RADIUS_KM` | `8` | Places within this distance of the station get its readings |
| `SAMW_UPSTREAM_TIMEOUT_MS` | `10000` | Per-upstream-call timeout (mobile's OkHttp runs the same 10 s) |
| `SAMW_JAVA_OPTS` | `-XX:MaxRAMPercentage=75 -XX:+UseSerialGC` | Container JVM flags |

## CSP

`default-src 'self'; img-src 'self' data: https://mesonet.agron.iastate.edu https://basemap.nationalmap.gov https://nowcoast.noaa.gov; style-src 'self';
font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'` — the only external
assets are the radar layers: the IEM reflectivity tiles, the USGS National Map basemap under them
(the desktop app's own basemap source), and the nowCOAST GOES satellite underlay (the mobile
`radar/Radar.kt` WMS template, latest scan, visible by day and longwave infrared at night).
