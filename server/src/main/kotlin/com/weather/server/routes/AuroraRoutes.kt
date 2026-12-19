package com.weather.server.routes

import com.weather.server.Aurora
import com.weather.server.CacheTtl
import com.weather.server.SWPC_KP_URL
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/aurora — the SWPC Kp forecast; one global file (about 7 KB, keyless), so a single
 * cache entry serves everyone, refreshed every 3 hours like the mobile card.
 */
fun Route.auroraRoutes(services: Services) {
    get("/api/aurora") {
        call.respond(
            services.cache.getOrLoad("aurora", CacheTtl.AURORA_MS) {
                Aurora.parse(services.upstream.getJson(SWPC_KP_URL))
            },
        )
    }
}
