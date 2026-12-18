package app.northvane.server.routes

import app.northvane.server.ApiError
import app.northvane.server.CacheTtl
import app.northvane.server.HttpStatusException
import app.northvane.server.NwsApi
import app.northvane.server.Params
import app.northvane.server.Services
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
        call.respond(
            services.cache.getOrLoad("alerts:$key", CacheTtl.ALERTS_MS) {
                try {
                    app.northvane.server.AlertsBody(NwsApi.alerts(services.upstream, key))
                } catch (e: HttpStatusException) {
                    // weather.gov answers 4xx for points outside its area (the mobile repo's note).
                    if (e.code in 400..499) {
                        throw ApiError.noCoverage("There is no U.S. alert feed for this place.")
                    }
                    throw e
                }
            },
        )
    }
}
