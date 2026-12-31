package com.weather.server

import com.weather.server.routes.airRoutes
import com.weather.server.routes.alertRoutes
import com.weather.server.routes.auroraRoutes
import com.weather.server.routes.currentRoutes
import com.weather.server.routes.forecastRoutes
import com.weather.server.routes.geoRoutes
import com.weather.server.routes.healthRoutes
import com.weather.server.routes.historyRoutes
import com.weather.server.routes.nowcastRoutes
import com.weather.server.routes.outageRoutes
import com.weather.server.routes.notifyRoutes
import com.weather.server.routes.placeRoutes
import com.weather.server.routes.pollenRoutes
import com.weather.server.routes.fieldRoutes
import com.weather.server.routes.radarRoutes
import com.weather.server.routes.riversRoutes
import com.weather.server.routes.tidesRoutes
import io.ktor.http.CacheControl
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.install
import io.ktor.server.http.content.staticResources
import io.ktor.server.plugins.calllogging.CallLogging
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.defaultheaders.DefaultHeaders
import io.ktor.server.plugins.forwardedheaders.XForwardedHeaders
import io.ktor.server.plugins.origin
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.request.path
import io.ktor.server.response.respond
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.route
import io.ktor.server.routing.routing
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory
import org.slf4j.event.Level

@OptIn(ExperimentalSerializationApi::class)
val ApiJson = Json {
    ignoreUnknownKeys = true
    // The contract shows nulls ("ends": null) and says fields go null when upstream omits them.
    explicitNulls = true
    encodeDefaults = true
}

private val log = LoggerFactory.getLogger("samw")

/** The server's web app: the API under /api, and the SPA everywhere else (docs/server-api.md). */
fun Application.module(services: Services) {
    install(ContentNegotiation) { json(ApiJson) }
    // The proxy appends the address it saw; earlier X-Forwarded-For entries are the client's own claims.
    if (services.config.trustProxy) install(XForwardedHeaders) { useLastProxy() }
    install(DefaultHeaders) {
        header("X-Content-Type-Options", "nosniff")
        header("Referrer-Policy", "same-origin")
        // The SPA and the API are same origin; only its own pages may frame it.
        header("X-Frame-Options", "SAMEORIGIN")
        // The only external asset is the IEM radar tile layer (mirrors the mobile app's radar map).
        header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data: https://mesonet.agron.iastate.edu https://basemap.nationalmap.gov https://nowcoast.noaa.gov; style-src 'self'; " +
                "font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'",
        )
    }
    // Reached over HTTPS (directly, or through a trusted proxy that says so): browsers keep to it.
    intercept(io.ktor.server.application.ApplicationCallPipeline.Plugins) {
        if (context.request.origin.scheme == "https") context.response.headers.append("Strict-Transport-Security", "max-age=31536000")
    }
    // Per-client budgets for the API (RateLimit.kt): a general one, and stricter ones for the
    // radar's gridded fields and the billed pollen lookups. The healthcheck is never limited.
    intercept(io.ktor.server.application.ApplicationCallPipeline.Plugins) {
        val path = context.request.path()
        if (!path.startsWith("/api/") || path == "/api/health") return@intercept
        val client = clientKey(context)
        val limiter = when {
            !services.apiLimiter.tryAcquire(client) -> services.apiLimiter
            path == "/api/field" && !services.fieldLimiter.tryAcquire(client) -> services.fieldLimiter
            path == "/api/pollen" && !services.pollenLimiter.tryAcquire(client) -> services.pollenLimiter
            else -> null
        } ?: return@intercept
        context.response.headers.append(io.ktor.http.HttpHeaders.RetryAfter, limiter.retryAfterSeconds(client).toString())
        context.respond(HttpStatusCode.TooManyRequests, ErrorBody("rate_limited", "Too many requests from this address; try again shortly."))
        finish()
    }
    install(CallLogging) {
        level = Level.INFO
        // Not the container's healthcheck pings, and not static files (the SPA polls nowcast and radar).
        filter { call -> call.request.path().startsWith("/api/") && call.request.path() != "/api/health" }
    }
    install(StatusPages) {
        exception<ApiError> { call, error ->
            call.respond(error.status, ErrorBody(error.code, error.message ?: "Error"))
        }
        exception<OutsideNwsCoverageException> { call, _ ->
            call.respond(HttpStatusCode.NotFound, ErrorBody("no_coverage", "This place is outside the National Weather Service's grid."))
        }
        exception<HttpStatusException> { call, error ->
            // Upstream answers we didn't choose to handle: a coverage 404 nobody caught is still a miss.
            if (error.code == 404) {
                call.respond(HttpStatusCode.NotFound, ErrorBody("no_coverage", "This place is outside the National Weather Service's grid."))
            } else {
                call.respond(HttpStatusCode.BadGateway, ErrorBody("upstream", "The weather service could not be reached."))
            }
        }
        exception<Throwable> { call, error ->
            // A connection that ended (a closed tab, a phone asleep) isn't a fault.
            if (error is kotlinx.coroutines.CancellationException) return@exception
            log.error("Failed: ${call.request.path()}", error)
            call.respond(HttpStatusCode.InternalServerError, ErrorBody("internal", "Something went wrong on the server"))
        }
    }

    routing {
        healthRoutes(services)
        geoRoutes(services)
        placeRoutes(services)
        currentRoutes(services)
        forecastRoutes(services)
        alertRoutes(services)
        nowcastRoutes(services)
        airRoutes(services)
        auroraRoutes(services)
        historyRoutes(services)
        tidesRoutes(services)
        riversRoutes(services)
        outageRoutes(services)
        pollenRoutes(services)
        radarRoutes(services)
        fieldRoutes(services)
        notifyRoutes(services)
        route("/api/{...}") {
            handle { call.respond(HttpStatusCode.NotFound, ErrorBody("not_found", "No such API")) }
        }

        // The SPA. Its built files carry hashes in their names, so they're cached for good;
        // the page itself is always checked, so an updated server is picked up at once.
        if (Services::class.java.getResource("/web/index.html") != null) {
            staticResources("/", "web") {
                default("index.html")
                cacheControl { url ->
                    if (url.path.contains("/assets/")) listOf(CacheControl.MaxAge(31_536_000, visibility = CacheControl.Visibility.Public))
                    else listOf(CacheControl.NoCache(null))
                }
            }
        } else {
            get("/") {
                call.respondText(
                    "The SuperAwesomeMagicalWeather server is running, but this build has no web app (build web/ first).",
                    ContentType.Text.Plain,
                )
            }
        }
    }
}
