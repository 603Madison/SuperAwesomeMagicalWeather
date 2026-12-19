package com.weather.server.routes

import com.weather.server.Acis
import com.weather.server.CacheTtl
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/history?lat=&lon=&days=7 — gridded observed days for "Did it rain?" and the
 * outlook ports (docs/server-api.md). days defaults to 7 and is clamped to 1..90: the Outlook
 * cards' frost/GDD approximations ask for ~60 (the mobile AcisClient's own DEFAULT_DAYS), and
 * the GridData POST handles 90 rows without breaking a sweat. Cached 1 h.
 */
fun Route.historyRoutes(services: Services) {
    get("/api/history") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val days = call.request.queryParameters["days"]?.trim()?.toIntOrNull()?.coerceIn(1, 90) ?: 7
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("history:$key:$days", CacheTtl.HISTORY_MS) {
                Acis.history(services.upstream, lat, lon, days)
            },
        )
    }
}
