package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.OpenMeteo
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import java.time.ZoneId

/**
 * GET /api/air — CAMS air quality; with SAMW_AIRNOW_KEY set, AirNow's monitor readings replace
 * the current value and the daily peaks (best of both). Cached 30 minutes.
 */
fun Route.airRoutes(services: Services) {
    get("/api/air") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("air:$key", CacheTtl.AIR_MS) {
                val cams = OpenMeteo.airCams(services.upstream, lat, lon)
                val airNowKey = services.config.airNowKey
                if (airNowKey == null) {
                    cams
                } else {
                    // AirNow hiccups shouldn't take the endpoint down: keep CAMS then.
                    runCatching {
                        OpenMeteo.airAirNow(services.upstream, lat, lon, airNowKey, ZoneId.of(cams.timeZone), cams)
                    }.getOrDefault(cams)
                }
            },
        )
    }
}
