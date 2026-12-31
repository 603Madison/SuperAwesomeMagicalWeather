package com.weather.server.routes

import com.weather.server.AlertOut
import com.weather.server.AlertsBody
import com.weather.server.IemAlerts
import com.weather.server.ApiError
import com.weather.server.CacheTtl
import com.weather.server.HttpStatusException
import com.weather.server.NwsApi
import com.weather.server.Params
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.coroutines.CancellationException
import org.slf4j.LoggerFactory

/**
 * GET /api/alerts — active weather.gov alerts for the point, Actual messages only (the parser
 * drops tests, exercises and cancellations), cached 5 minutes like the mobile background checks;
 * the IEM backup stands in while weather.gov is down (see [cachedAlerts]).
 */
fun Route.alertRoutes(services: Services) {
    get("/api/alerts") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        val key = Params.key(lat, lon)
        call.respond(cachedAlerts(services, key))
    }
}

/**
 * The route's load, shared with the notification scheduler (one cache entry per place).
 *
 * weather.gov first. When it fails on its side — 5xx, a timeout, a dropped connection, an
 * unreadable answer — the Iowa Environmental Mesonet's copy of the same VTEC events answers
 * instead (`source: "iem"`), cached only [CacheTtl.ALERTS_BACKUP_MS] so the next check goes back
 * to weather.gov soon. A 4xx is weather.gov's real answer (outside its area) and stays a
 * no_coverage. When both fail the error surfaces: an empty list would claim "no alerts" in the
 * middle of a storm. A stale answer is served only while it's at most
 * [CacheTtl.ALERTS_STALE_MAX_MS] past expiry, for the same reason.
 */
internal suspend fun cachedAlerts(services: Services, key: String): AlertsBody =
    services.cache.getOrLoad(
        "alerts:$key",
        ttlFor = { body: AlertsBody -> if (body.source == "iem") CacheTtl.ALERTS_BACKUP_MS else CacheTtl.ALERTS_MS },
        staleMaxMillis = CacheTtl.ALERTS_STALE_MAX_MS,
    ) {
        loadAlerts(
            nws = { NwsApi.alerts(services.upstream, key) },
            backup = {
                val (lat, lon) = key.split(',').map { it.toDouble() }
                IemAlerts.alerts(services.upstream, lat, lon)
            },
        )
    }

/** The source choice, apart from HTTP so the tests can drive it. */
internal suspend fun loadAlerts(nws: suspend () -> List<AlertOut>, backup: suspend () -> List<AlertOut>): AlertsBody {
    val failure: Exception = try {
        return AlertsBody(nws(), source = "nws")
    } catch (e: CancellationException) {
        throw e
    } catch (e: HttpStatusException) {
        // weather.gov answers 4xx for points outside its area (the mobile repo's note).
        if (e.code in 400..499) throw ApiError.noCoverage("There is no U.S. alert feed for this place.")
        e
    } catch (e: Exception) {
        e
    }
    log.warn("weather.gov alerts failed ({}); trying the IEM backup", failure.message)
    return try {
        AlertsBody(backup(), source = "iem")
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        log.warn("IEM backup alerts failed too ({})", e.message)
        // weather.gov's own failure is the one to report (502/504 from the contract's errors).
        throw failure as? ApiError ?: ApiError.upstream("The alert services could not be reached.")
    }
}

private val log = LoggerFactory.getLogger("samw")
