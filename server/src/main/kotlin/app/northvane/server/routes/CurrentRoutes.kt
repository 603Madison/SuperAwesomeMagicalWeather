package app.northvane.server.routes

import app.northvane.server.CacheTtl
import app.northvane.server.NwsApi
import app.northvane.server.Observed
import app.northvane.server.Params
import app.northvane.server.Services
import app.northvane.server.ApiError
import app.northvane.server.Owm
import app.northvane.server.round
import app.northvane.server.fraction
import app.northvane.server.toInt
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime

@Serializable
data class CurrentBody(
    val source: String,
    val timeZone: String?,
    val observedAt: String?,
    val stationName: String?,
    val text: String?,
    val icon: app.northvane.server.IconOut?,
    val condition: String,
    val temperatureC: Double?,
    val feelsLikeC: Double?,
    val humidity: Double?,
    val dewpointC: Double?,
    val windSpeedKph: Double?,
    val windGustKph: Double?,
    val windDirection: Int?,
    val pressureHpa: Double?,
    val visibilityKm: Double?,
    val precipitationMm: Double?,
    val isNight: Boolean,
)

/**
 * GET /api/current — the latest station observation, the first five stations tried like the
 * mobile WeatherRepository, falling back to the first hourly forecast period (its "estimate"),
 * or OpenWeatherMap outside NWS coverage. Cached 10 minutes.
 */
fun Route.currentRoutes(services: Services) {
    get("/api/current") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("current:$key", CacheTtl.CURRENT_MS) { buildCurrent(services, lat, lon) },
        )
    }
}

internal suspend fun buildCurrent(services: Services, lat: Double, lon: Double): CurrentBody {
    val place = resolvePlace(services, lat, lon)
    val point = place.point
    if (point == null) {
        // Outside the NWS grid: OpenWeatherMap stands in when the server has a key (mobile parity).
        val owm = services.config.owmKey?.let { runCatching { Owm.current(services.upstream, lat, lon, it) }.getOrNull() }
            ?: throw ApiError.noCoverage("This place is outside the National Weather Service's grid.")
        return owm.toBody(source = "observation", timeZone = null)
    }
    val zone = NwsApi.zoneOf(point)
    val now = Instant.now()

    // NWS stations sometimes report null temperature or go quiet: try the next-nearest ones.
    var best: Observed? = null
    for (station in place.stations.take(5)) {
        try {
            val obs = NwsApi.latestObservation(services.upstream, station)
            if (obs.temperatureC != null && obs.isFresh(now, FRESH)) {
                return obs.toBody("observation", zone.id)
            }
            if (best == null) best = obs
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // One station's trouble shouldn't sink the endpoint.
        }
    }

    // A days-old or temperature-less station reading doesn't count: OWM (with a key) is better.
    val usable = best?.takeIf { it.temperatureC != null && it.isFresh(now, FRESH) }
    val owmKey = services.config.owmKey
    if (usable == null && owmKey != null) {
        val owm = runCatching { Owm.current(services.upstream, lat, lon, owmKey) }.getOrNull()
        if (owm != null) return owm.toBody("observation", zone.id)
    }
    // An older reading beats the estimate only while it's still reasonably recent (mobile's 6 h).
    best?.takeIf { it.temperatureC != null && it.isFresh(now, STALE) }?.let { return it.toBody("observation", zone.id) }

    // The mobile "estimate": the first hourly forecast period stands in for an observation.
    val hourly = NwsApi.hourlyPeriods(services.upstream, point).takeIf { it.isNotEmpty() }
        ?: throw ApiError.upstream("Neither observations nor a forecast came back for this place.")
    val first = hourly.first()
    return CurrentBody(
        source = "hourly_estimate",
        timeZone = zone.id,
        observedAt = first.startText,
        stationName = null,
        text = first.shortForecast,
        icon = first.icon,
        condition = first.condition.slug,
        temperatureC = round(first.temperatureC, 1),
        // The mobile estimate carries no feels-like either; nothing here would be measured.
        feelsLikeC = null,
        humidity = fraction(first.humidityPercent),
        dewpointC = round(first.dewpointC, 1),
        windSpeedKph = round(first.windKph, 1),
        windGustKph = null,
        windDirection = toInt(NwsApi.windDirectionDegrees(first.windDirection)),
        pressureHpa = null,
        visibilityKm = null,
        precipitationMm = null,
        isNight = !first.iconIsDay,
    )
}

private val FRESH: Duration = Duration.ofHours(2)
private val STALE: Duration = Duration.ofHours(6)

private fun Observed.isFresh(now: Instant, maxAge: Duration): Boolean =
    observedAt?.let { runCatching { Duration.between(OffsetDateTime.parse(it).toInstant(), now) <= maxAge }.getOrDefault(false) } ?: false

/** The contract's /api/current envelope from a parsed observation (metric, null-safe). */
internal fun Observed.toBody(source: String, timeZone: String?): CurrentBody = CurrentBody(
    source = source,
    timeZone = timeZone,
    observedAt = observedAt,
    stationName = stationName,
    text = text,
    icon = icon,
    condition = condition.slug,
    temperatureC = round(temperatureC, 1),
    feelsLikeC = round(feelsLikeC, 1),
    humidity = fraction(humidityPercent),
    dewpointC = round(dewpointC, 1),
    windSpeedKph = round(windSpeedKph, 1),
    windGustKph = round(windGustKph, 1),
    windDirection = toInt(windDirectionDeg),
    pressureHpa = round(pressureHpa, 1),
    visibilityKm = round(visibilityKm, 1),
    precipitationMm = round(precipitationMm, 2),
    isNight = !isDaytime,
)
