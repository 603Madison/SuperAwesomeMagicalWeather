package com.weather.server.routes

import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.serialization.Serializable

@Serializable
data class HealthBody(val status: String, val version: String, val uptimeSeconds: Long)

@Serializable
data class KeysBody(val owm: Boolean, val airnow: Boolean, val pollen: Boolean, val weewx: Boolean)

@Serializable
data class MetaBody(val version: String, val keys: KeysBody)

/** The container healthcheck's endpoint and the SPA's sources footer. */
fun Route.healthRoutes(services: Services) {
    get("/api/health") {
        call.respond(
            HealthBody(
                status = "ok",
                version = Services.version,
                uptimeSeconds = (System.currentTimeMillis() - services.startedAt) / 1000,
            ),
        )
    }
    get("/api/meta") {
        call.respond(
            MetaBody(
                version = Services.version,
                keys = KeysBody(
                    owm = services.config.owmKey != null,
                    airnow = services.config.airNowKey != null,
                    pollen = services.config.pollenKey != null,
                    // A station without a location is never used (CurrentRoutes.weewxCovers).
                    weewx = services.config.weewxUrl != null && services.config.weewxLat != null && services.config.weewxLon != null,
                ),
            ),
        )
    }
}
