package com.weather.server.routes

import com.weather.server.AlertsBody
import com.weather.server.ApiError
import com.weather.server.CacheTtl
import com.weather.server.HttpStatusException
import com.weather.server.NwsApi
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/alerts — active weather.gov alerts for the point, Actual messages only (the parser
 * drops tests, exercises and cancellations), cached 5 minutes like the mobile background checks.
 */
fun Route.alertRoutes(services: Services) {
    get("/api/alerts") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(cachedAlerts(services, key))
    }
}

/** The route's load, shared with the notification scheduler (one cache entry per place). */
internal suspend fun cachedAlerts(services: Services, key: String): AlertsBody =
    services.cache.getOrLoad("alerts:$key", CacheTtl.ALERTS_MS) {
        try {
            com.weather.server.AlertsBody(NwsApi.alerts(services.upstream, key))
        } catch (e: HttpStatusException) {
            // weather.gov answers 4xx for points outside its area (the mobile repo's note).
            if (e.code in 400..499) {
                throw ApiError.noCoverage("There is no U.S. alert feed for this place.")
            }
            throw e
        }
    }
