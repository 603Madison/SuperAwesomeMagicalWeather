package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Params
import com.weather.server.Rivers
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import java.time.Instant

/**
 * GET /api/rivers?lat=&lon= — the six nearest USGS gauges with stage, 6-hour stage change,
 * discharge and water temperature (docs/server-api.md). An empty box (no gages reporting
 * nearby) is a normal empty answer, 200. Cached 1 h; USGS updates 15-minute data anyway.
 */
fun Route.riversRoutes(services: Services) {
    get("/api/rivers") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("rivers:$key", CacheTtl.RIVERS_MS) {
                Rivers.report(services.upstream, services.cache, lat, lon, Instant.now())
            },
        )
    }
}
