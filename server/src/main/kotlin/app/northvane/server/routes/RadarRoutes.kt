package app.northvane.server.routes

import app.northvane.server.Radar
import app.northvane.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import java.time.Instant

/**
 * GET /api/radar/times — the IEM frame clock. No upstream call and no cache: the answer is
 * arithmetic on the wall clock, and clients poll it as the animation advances.
 */
fun Route.radarRoutes(services: Services) {
    get("/api/radar/times") {
        call.respond(Radar.body(Instant.now()))
    }
}
