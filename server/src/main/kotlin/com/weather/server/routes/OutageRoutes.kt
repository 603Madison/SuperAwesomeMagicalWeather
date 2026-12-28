package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Outages
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/outages?lat=&lon=&town= — utility outage counts for the place's town
 * (docs/server-api.md). Cached 5 minutes per coordinate; every failure mode answers
 * {supported: false, note} with a 200 so the web just drops its live strip.
 */
fun Route.outageRoutes(services: Services) {
    get("/api/outages") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val town = call.request.queryParameters["town"]?.take(80)
        val key = Params.key(lat, lon) + (town?.lowercase()?.let { ":$it" } ?: "")
        val body = services.cache.getOrLoad("outages:$key", CacheTtl.OUTAGES_MS) {
            Outages.report(services.upstream, lat, lon, town)
        }
        call.respond(body)
    }
}
