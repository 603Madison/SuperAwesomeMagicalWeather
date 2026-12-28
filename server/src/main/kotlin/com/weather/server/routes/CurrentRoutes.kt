package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.NwsApi
import com.weather.server.Observed
import com.weather.server.Params
import com.weather.server.Services
import com.weather.server.ApiError
import com.weather.server.HttpStatusException
import com.weather.server.Owm
import com.weather.server.ServerConfig
import com.weather.server.Solar
import com.weather.server.WeeWx
import com.weather.server.WeeWxReading
import com.weather.server.round
import com.weather.server.fraction
import com.weather.server.toInt
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import org.slf4j.LoggerFactory
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

@Serializable
data class CurrentBody(
    val source: String,
    val timeZone: String?,
    val observedAt: String?,
    val stationName: String?,
    val text: String?,
    val icon: com.weather.server.IconOut?,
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

private val log = LoggerFactory.getLogger("samw")

/**
 * GET /api/current — with `SAMW_WEEWX_URL` the local station is tried first and wins while fresh
 * (mobile's chooseCurrent order: WeeWX > fresh NWS observation > OWM > hourly estimate); anything
 * wrong with the station falls back to NWS silently. Without it: the latest station observation,
 * the first five tried like the mobile WeatherRepository, falling back to the first hourly forecast
 * period (its "estimate"), or OpenWeatherMap outside NWS coverage. Cached 10 minutes (WeeWX 2).
 */
fun Route.currentRoutes(services: Services) {
    get("/api/current") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        val body = if (weewxCovers(services.config, lat, lon)) {
            buildCurrent(services, lat, lon, key)
        } else {
            services.cache.getOrLoad("current:$key", CacheTtl.CURRENT_MS) { buildNwsCurrent(services, lat, lon) }
        }
        call.respond(body)
    }
}

/**
 * Whether the home station describes this place: it's configured, its location is set, and the
 * place is within its radius (the mobile app's WeeWxStation.covers). With no location the
 * station is never used: the server can't tell which places it describes, and one backyard's
 * readings must not be served for every place anyone looks up.
 */
internal fun weewxCovers(config: ServerConfig, lat: Double, lon: Double): Boolean {
    if (config.weewxUrl == null) return false
    val sLat = config.weewxLat ?: return false
    val sLon = config.weewxLon ?: return false
    return distanceKm(sLat, sLon, lat, lon) <= config.weewxRadiusKm
}

/** Great-circle distance (haversine), as the mobile GeoPoint.distanceKm. */
internal fun distanceKm(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val a = sin(dLat / 2).pow(2) + cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2).pow(2)
    return 2 * 6_371.0 * asin(sqrt(a.coerceIn(0.0, 1.0)))
}

/** Current conditions for a place the station covers (callers check [weewxCovers] first). */
internal suspend fun buildCurrent(services: Services, lat: Double, lon: Double, key: String): CurrentBody {
    // The home station rides its own 2-minute cache key (contract), and any failure of it is
    // invisible: debug log, then the NWS chain answers (mobile: a dead station never breaks the page).
    val reading = weewxReading(services, lat, lon)
    val base = try {
        services.cache.getOrLoad("current:$key", CacheTtl.CURRENT_MS) { buildNwsCurrent(services, lat, lon) }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        if (reading == null) throw e // nothing local to stand in: surface the NWS failure as before
        null
    }
    return reading?.let { mergeWeeWx(it, base, lat, lon) } ?: base!!
}

/** The fresh WeeWX reading, or null (station absent, unhappy, or stale). Never throws. */
private suspend fun weewxReading(services: Services, lat: Double, lon: Double): WeeWxReading? {
    // One station, one reading: keyed by the station, not by the place asking.
    services.cache.peek<WeeWxReading>(WEEWX_CACHE_KEY)?.let { return it }
    val reading = try {
        WeeWx.fetch(services.upstream, services.config, zoneProvider = { weewxZone(services, lat, lon) })
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        log.debug("WeeWX station unusable, falling back to NWS: {}", e.message)
        return null
    }
    services.cache.put(WEEWX_CACHE_KEY, reading, CacheTtl.WEEWX_MS)
    return reading
}

/** The station reading's cache key: the server has one station, so one entry. */
internal const val WEEWX_CACHE_KEY = "weewx:station"

/** realtime.txt stamps are station-local wall time: read in the place's zone, mobile's rule. */
private suspend fun weewxZone(services: Services, lat: Double, lon: Double): ZoneId =
    try {
        resolvePlace(services, lat, lon).point?.let { NwsApi.zoneOf(it) } ?: ZoneId.systemDefault()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        ZoneId.systemDefault()
    }

/**
 * The contract's weewx envelope: the station's measurements win, anything it doesn't report
 * (sky text, icon, visibility) comes from the NWS partner — mobile's chooseCurrent merge, where
 * the skin JSON carries no icon code of its own, so the condition is the observation's (its text
 * mapped through Condition.fromText when NWS sent no icon).
 */
internal fun mergeWeeWx(reading: WeeWxReading, base: CurrentBody?, lat: Double, lon: Double): CurrentBody {
    val observed = reading.observedAt
    return CurrentBody(
        source = "weewx",
        timeZone = base?.timeZone,
        observedAt = observed?.toString() ?: base?.observedAt,
        stationName = reading.stationName,
        text = base?.text,
        icon = base?.icon,
        condition = base?.condition ?: "unknown",
        temperatureC = round(reading.temperatureC ?: base?.temperatureC, 1),
        feelsLikeC = round(reading.feelsLikeC ?: base?.feelsLikeC, 1),
        humidity = fraction(reading.humidityPercent) ?: base?.humidity,
        dewpointC = round(reading.dewpointC ?: base?.dewpointC, 1),
        windSpeedKph = round(reading.windSpeedKph ?: base?.windSpeedKph, 1),
        windGustKph = round(reading.windGustKph ?: base?.windGustKph, 1),
        windDirection = toInt(reading.windDirectionDeg ?: base?.windDirection?.toDouble()),
        pressureHpa = round(reading.pressureHpa ?: base?.pressureHpa, 1),
        visibilityKm = base?.visibilityKm, // a private station doesn't measure it (mobile fills from NWS)
        precipitationMm = round(reading.rainTodayMm ?: base?.precipitationMm, 2),
        // Mobile's withDaylight: a WeeWX source's night flag comes from the sun, not the airport.
        isNight = observed?.let { !Solar.isDaylight(lat, lon, it) } ?: (base?.isNight ?: false),
    )
}

internal suspend fun buildNwsCurrent(services: Services, lat: Double, lon: Double): CurrentBody {
    val place = resolvePlace(services, lat, lon)
    val point = place.point
    if (point == null) {
        // Outside the NWS grid: OpenWeatherMap stands in when the server has a key (mobile parity).
        val owm = services.config.owmKey?.let { owmCurrent(services, lat, lon, it) }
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
        val owm = owmCurrent(services, lat, lon, owmKey)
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

/** The OpenWeatherMap fallback, null on failure; each new kind of failure is logged once at warn. */
private suspend fun owmCurrent(services: Services, lat: Double, lon: Double, apiKey: String): Observed? =
    try {
        Owm.current(services.upstream, lat, lon, apiKey)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        val kind = (e as? HttpStatusException)?.let { "HTTP ${it.code}" } ?: e.javaClass.simpleName
        if (owmFailuresLogged.add(kind)) log.warn("OpenWeatherMap fallback failed ({}): {}", kind, e.message)
        else log.debug("OpenWeatherMap fallback failed again ({})", kind)
        null
    }

private val owmFailuresLogged: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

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
