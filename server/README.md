# SuperAwesomeMagicalWeather server

The self-hosted web copy of the app. The server talks to the same keyless public APIs the mobile
app uses — NOAA/NWS for forecasts, observations and alerts, Open-Meteo for geocoding, the
nowcast and air quality, SWPC for the aurora, IEM for radar tiles and the HRRR future cast,
RCC-ACIS for recent observed days, NOAA CO-OPS for tides and USGS for rivers — and serves the
web app from the same port, so opening `http://your-server:8080` looks and reads like the phone
app.

**There are no accounts, and there never will be.** Weather is public; the standalone mobile app
needs no login either. Everything personal — units, theme, saved places — lives in your browser's
`localStorage`, and the optional API keys come from the server's environment, never the browser.
The reasoning is in [docs/server-api.md](../docs/server-api.md).

## Run it

With podman (or docker, the same commands):

```sh
cd deploy && podman compose up -d      # or docker compose up -d
```

[`deploy/compose.yaml`](../deploy/compose.yaml) and the
[`deploy/superawesomemagicalweather.container`](../deploy/superawesomemagicalweather.container)
Quadlet unit are the podman pointers; both publish host `:8085` and mount `./data` at `/data`. The
data volume holds only the browser-notification files: `vapid.json` (the server's push identity)
and `subscriptions.json` (opt-in subscriptions). Everything else is in-RAM caches. Lose the volume
and the server starts clean; browsers that had notifications on need to turn them on again.

Images are published for `linux/amd64` and `linux/arm64`. To build one: `podman build -t
superawesomemagicalweather .` in the repository.

## Settings

Environment variables (all optional; the full table with defaults is in
[docs/server-api.md](../docs/server-api.md)):

| Variable | |
| --- | --- |
| `SAMW_PORT`, `SAMW_HOST` | Where the server listens (`8080`, `0.0.0.0`). |
| `SAMW_DATA_DIR` | The `/data` mount point (push identity and subscriptions). |
| `SAMW_TRUST_PROXY` | Believe `X-Forwarded-*` headers behind your own reverse proxy: the client address (for rate limits) is the one the proxy appended to `X-Forwarded-For`. Off by default; leave it off when the server is reachable directly. |
| `SAMW_RATE_LIMIT_PER_MIN` | Requests per client per minute to `/api/` (`300`, also the burst); `0` turns limiting off. Past it: `429` with `Retry-After`. `/api/health` is never limited. |
| `SAMW_FIELD_RATE_LIMIT_PER_MIN` | Radar layer fields (`/api/field`) per client per minute (`60`, burst 120). |
| `SAMW_POLLEN_RATE_LIMIT_PER_HOUR` | `/api/pollen` per client per hour (`30`): each new place is a billed Google lookup. |
| `SAMW_SUBSCRIBE_RATE_LIMIT_PER_HOUR` | Push subscribes per client per hour (`30`). |
| `SAMW_MAX_SUBSCRIPTIONS` | The most push subscriptions kept (`500`); new ones get `503` past it. |
| `SAMW_VAPID_SUBJECT` | The push contact sent to browser push services: `mailto:you@example.com` or an `https://` URL (default: the project's GitHub URL). Apple refuses `@localhost` addresses. |
| `SAMW_WEEWX_URL` | Your weather station, the preferred current-conditions source near it. |
| `SAMW_WEEWX_LAT`, `SAMW_WEEWX_LON` | Where the station is. **Required** for the station to be used: without them the server can't tell which places it describes, so it never uses it. |
| `SAMW_WEEWX_RADIUS_KM` | Places within this distance of the station get its readings (`8`, the phone app's default). |
| `SAMW_PUBLIC_URL` | The address people use; shown in the start-up log. |
| `SAMW_OWM_KEY` | OpenWeatherMap: the fallback source outside NWS coverage. |
| `SAMW_AIRNOW_KEY` | EPA AirNow: preferred over the CAMS model for air quality. |
| `SAMW_POLLEN_KEY` | Google Pollen: the Outlook pollen card (hidden without it). |
| `SAMW_UPSTREAM_TIMEOUT_MS` | Per-upstream-call timeout (`10000`). |
| `SAMW_JAVA_OPTS` | Container JVM flags. |

Behind a reverse proxy: publish the port on the machine only (`127.0.0.1:8085:8080`), set
`SAMW_TRUST_PROXY=true`, and point the proxy at it; see `deploy/compose.yaml` for the comments.

## Develop

```sh
cd web && npm install && npm run build      # the web app, bundled into the server
SAMW_SERVER_ONLY=1 ./gradlew :server:installDist
SAMW_DATA_DIR=./data server/build/install/samw-server/bin/samw-server
```

Or, while working on the web app, let Vite hot-reload and proxy the API:

```sh
cd web && npm run dev    # :5173 with /api proxied to :8080
```

Tests (all offline; the server's parsers are pure, like the mobile core's):

```sh
SAMW_SERVER_ONLY=1 ./gradlew :server:test
```

The API contract — endpoints, JSON shapes, cache TTLs, error format, CSP — is
[docs/server-api.md](../docs/server-api.md).
