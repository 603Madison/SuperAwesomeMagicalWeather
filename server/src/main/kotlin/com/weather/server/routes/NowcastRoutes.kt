package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.OpenMeteo
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/nowcast — Open-Meteo's 15-minute precipitation steps for the next two hours (the US
 * feed is NOAA HRRR), cached 5 minutes. The SPA derives the "Rain in about 20 min" headline
 * itself, like the mobile app does.
 */
fun Route.nowcastRoutes(services: Services) {
    get("/api/nowcast") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad("nowcast:$key", CacheTtl.NOWCAST_MS) {
                OpenMeteo.nowcast(services.upstream, lat, lon)
            },
        )
    }
}
