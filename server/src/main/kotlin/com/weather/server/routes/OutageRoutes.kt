package com.weather.server.routes

import com.weather.server.CacheTtl
import com.weather.server.Outages
import com.weather.server.Params
import com.weather.server.Services
import com.weather.server.inEversourceTerritory
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/outages?lat=&lon=&town= — utility outage counts for the place's town
 * (docs/server-api.md). The utility feed is one document for its whole territory, so it is read
 * once per [CacheTtl.OUTAGES_MS] for everybody and each request picks its town out of that copy:
 * the free-text town never reaches a cache key or the upstream. Every failure mode answers
 * {supported: false, note} with a 200 so the web just drops its live strip.
 */
fun Route.outageRoutes(services: Services) {
    get("/api/outages") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val town = call.request.queryParameters["town"]?.take(80)
        if (!inEversourceTerritory(lat, lon)) return@get call.respond(Outages.outsideTerritory())
        val feed = services.cache.getOrLoad(
            "outages:eversource",
            // A feed that didn't answer is retried after a minute, not five.
            ttlFor = { f: Outages.FeedResult -> if (f.answered) CacheTtl.OUTAGES_MS else 60_000L },
            staleMaxMillis = CacheTtl.OUTAGES_MS,
        ) { Outages.fetchRegions(services.upstream) }
        call.respond(Outages.reportFrom(feed, town))
    }
}
