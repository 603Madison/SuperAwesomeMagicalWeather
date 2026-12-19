package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Pollen
import com.weather.server.PollenUnavailable
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/pollen?lat=&lon= — the Outlook pollen card's data (docs/server-api.md). Without a
 * configured SAMW_POLLEN_KEY the answer is {"available":false} and no request goes to Google:
 * the key costs money per lookup and belongs to the operator, never to visitors. Cached 6 h.
 */
fun Route.pollenRoutes(services: Services) {
    get("/api/pollen") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = services.config.pollenKey ?: return@get call.respond(PollenUnavailable(false))
        val place = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("pollen:$place", CacheTtl.POLLEN_MS) {
                Pollen.forecast(services.upstream, lat, lon, key)
            },
        )
    }
}
