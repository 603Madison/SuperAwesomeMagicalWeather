package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Radar
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import java.time.Instant

/**
 * GET /api/radar/times — the IEM frame clock. Past frames are still wall-clock arithmetic;
 * the HRRR future tail adds one small IEM metadata fetch, so the whole answer is now cached
 * for 10 minutes (docs/server-api.md). An unreachable run leaves `future` empty, as the contract.
 */
fun Route.radarRoutes(services: Services) {
    get("/api/radar/times") {
        call.respond(
            services.cache.getOrLoad("radar:times", CacheTtl.RADAR_MS) {
                val now = Instant.now()
                Radar.body(now, Radar.runInit(services.upstream, now))
            },
        )
    }
}
