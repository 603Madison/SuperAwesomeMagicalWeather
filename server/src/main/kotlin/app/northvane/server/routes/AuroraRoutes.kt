package app.northvane.server.routes

import app.northvane.server.Aurora
import app.northvane.server.CacheTtl
import app.northvane.server.SWPC_KP_URL
import app.northvane.server.Services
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
