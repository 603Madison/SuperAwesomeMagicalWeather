package app.northvane.server.routes

import app.northvane.server.CacheTtl
import app.northvane.server.OpenMeteo
import app.northvane.server.Params
import app.northvane.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get

/**
 * GET /api/geo/search?q= — Open-Meteo's free geocoder, US/CA first, "lat, lon" answering
 * itself, cached a day (the contract's geocoding throttle; searches barely change).
 */
fun Route.geoRoutes(services: Services) {
    get("/api/geo/search") {
        val q = call.request.queryParameters["q"].orEmpty().trim()
        if (q.isEmpty()) throw app.northvane.server.ApiError.badRequest("Give a place name or \"lat, lon\" to search for.")
        call.respond(services.cache.getOrLoad("geo:$q", CacheTtl.GEO_MS) { OpenMeteo.geoSearch(services.upstream, q) })
    }
}
