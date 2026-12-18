package app.northvane.server.routes

import app.northvane.server.CacheTtl
import app.northvane.server.NwsApi
import app.northvane.server.NwsPoint
import app.northvane.server.NwsStation
import app.northvane.server.Params
import app.northvane.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.serialization.Serializable

/**
 * /api/place and the shared grid-metadata lookup every weather endpoint begins with.
 * Cached for a day: NWS grid metadata for a coordinate essentially never changes
 * (the mobile app keeps it for two weeks, WeatherRepository.POINT_CACHE_MS).
 */
@Serializable
data class PlaceBody(
    val covered: Boolean,
    val timeZone: String?,
    val city: String?,
    val state: String?,
    val gridId: String?,
    val gridX: Int?,
    val gridY: Int?,
    val radarStation: String?,
)

/** The points answer plus its station list; outside marks a place NWS doesn't cover. */
class ResolvedPlace(val point: NwsPoint?, val stations: List<NwsStation>, val outside: Boolean)

internal suspend fun resolvePlace(services: Services, lat: Double, lon: Double): ResolvedPlace {
    val key = Params.key(lat, lon)
    return services.cache.getOrLoad("place:$key", CacheTtl.POINT_MS) {
        try {
            val point = NwsApi.point(services.upstream, key)
            // Stations fail now and then; the forecast endpoints don't need them, current tries later.
            val stations = runCatching { NwsApi.stations(services.upstream, point) }.getOrDefault(emptyList())
            ResolvedPlace(point, stations, outside = false)
        } catch (_: app.northvane.server.OutsideNwsCoverageException) {
            ResolvedPlace(null, emptyList(), outside = true)
        }
    }
}

fun Route.placeRoutes(services: Services) {
    get("/api/place") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val place = resolvePlace(services, lat, lon)
        val point = place.point
        if (point == null) {
            // Outside the NWS grid: 404 no_coverage, unless an OWM key makes us a source there.
            if (services.config.owmKey == null) {
                throw app.northvane.server.ApiError.noCoverage("This place is outside the National Weather Service's grid.")
            }
            call.respond(PlaceBody(false, null, null, null, null, null, null, null))
        } else {
            call.respond(
                PlaceBody(
                    covered = true,
                    timeZone = point.timeZone,
                    city = point.city,
                    state = point.state,
                    gridId = point.gridId,
                    gridX = point.gridX,
                    gridY = point.gridY,
                    radarStation = point.radarStation,
                ),
            )
        }
    }
}
