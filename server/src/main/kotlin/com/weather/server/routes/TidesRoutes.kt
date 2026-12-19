package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Params
import com.weather.server.Services
import com.weather.server.Tides
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import java.time.Instant

/**
 * GET /api/tides?lat=&lon= — the nearest CO-OPS station's predictions and water temperature
 * (docs/server-api.md). Inland places get station:null with a 200: "no tide here" is the
 * upstream's real answer, not an error (the SPA just hides the card). Cached 1 h.
 */
fun Route.tidesRoutes(services: Services) {
    get("/api/tides") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("tides:$key", CacheTtl.TIDES_MS) {
                Tides.tides(services.upstream, lat, lon, Instant.now())
            },
        )
    }
}
