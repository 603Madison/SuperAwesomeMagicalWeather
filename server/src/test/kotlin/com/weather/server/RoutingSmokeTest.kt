package com.weather.server

import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.io.File
import java.time.Instant

/**
 * Wiring checks on the test host, offline: routes that need no upstream (health, meta, pollen
 * without a key, the radar clock and the history clamp with their caches pre-seeded), the
 * contract's JSON error format, and the security headers. No network, no real ports.
 */
class RoutingSmokeTest {
    private fun healthChecks(block: suspend (io.ktor.client.HttpClient) -> Unit) = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0))
        try {
            application { module(services) }
            block(client)
        } finally {
            services.close()
        }
    }

    @Test
    fun healthAndMetaAndHeaders() = healthChecks { http ->
        val health = http.get("/api/health")
        assertEquals(HttpStatusCode.OK, health.status)
        val body = LenientJson.parseToJsonElement(health.bodyAsText()).asObj()!!
        assertEquals("ok", body.str("status"))
        assertEquals(Services.version, body.str("version"))
        assertTrue(body.long("uptimeSeconds")!! >= 0)

        val meta = LenientJson.parseToJsonElement(http.get("/api/meta").bodyAsText()).asObj()!!
        assertEquals(Services.version, meta.str("version"))
        // No keys in this config: the SPA shows all four sources as absent.
        val keys = meta.obj("keys")!!
        assertEquals(setOf("owm", "airnow", "pollen", "weewx"), keys.keys)
        assertEquals(false, keys.bool("owm"))
        assertEquals(false, keys.bool("airnow"))
        assertEquals(false, keys.bool("pollen"))
        assertEquals(false, keys.bool("weewx"))

        // The contract's CSP, with IEM as the only external origin.
        val csp = health.headers["Content-Security-Policy"].orEmpty()
        assertTrue("default-src 'self'" in csp)
        assertTrue("https://mesonet.agron.iastate.edu" in csp)
        assertTrue("https://basemap.nationalmap.gov https://nowcoast.noaa.gov" in csp)
        assertTrue("frame-ancestors 'self'" in csp)
        assertEquals("nosniff", health.headers["X-Content-Type-Options"])
    }

    @Test
    fun radarClockServesPastAndFutureFrames() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0))
        // Seed the 10-minute cache entry: the route then answers without touching IEM at all.
        // IEM's run inits are top-of-hour, so the seed uses one (the wall clock here is 21:07).
        val now = Instant.parse("2026-12-18T21:07:00Z")
        services.cache.put("radar:times", Radar.body(now, Instant.parse("2026-12-18T21:00:00Z")), CacheTtl.RADAR_MS)
        application { module(services) }
        try {
            val response = client.get("/api/radar/times")
            assertEquals(HttpStatusCode.OK, response.status)
            val body = LenientJson.parseToJsonElement(response.bodyAsText()).asObj()!!
            assertEquals("https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0", body.str("base"))
            assertEquals(7, body.int("maxZoom"))
            val frames = body.arr("frames")!!
            assertEquals(24, frames.size)
            val first = frames.first().asObj()!!
            assertTrue(first.long("epochMs")!! > 0)
            assertTrue(first.str("layer")!!.matches(Regex("nexrad-n0q-900913(-m(05|10|15|20|25|30|35|40|45|50|55)m)?")))
            assertTrue(first.str("label")!!.matches(Regex("\\d{2}:\\d{2}")))

            // The contract's future tail: HRRR layers, tagged, no isForecast on the past ones.
            assertEquals(null, first.str("isForecast"))
            val future = body.arr("future")!!
            assertEquals(12, future.size)
            val f0 = future.first().asObj()!!
            assertEquals("hrrr::REFD-F0015-202612182100", f0.str("layer"))
            assertEquals("21:15", f0.str("label"))
            assertEquals(true, f0.bool("isForecast"))
        } finally {
            services.close()
        }
    }

    @Test
    fun pollenHidesItselfWithoutAKey() = healthChecks { http ->
        // The exact contract shape: {"available":false}, and it needs no upstream call.
        val response = http.get("/api/pollen?lat=33.9585&lon=-83.3775")
        assertEquals(HttpStatusCode.OK, response.status)
        val body = LenientJson.parseToJsonElement(response.bodyAsText()).asObj()!!
        assertEquals(setOf("available"), body.keys)
        assertEquals(false, body.bool("available"))
    }

    @Test
    fun historyDaysClampToTheContractBound() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0))
        // Seed the 90-day entry: days=99 must be clamped onto it (cache hit), never reach ACIS.
        services.cache.put(
            "history:33.9585,-83.3775:90",
            HistoryBody(HistoryMeta("SEED", -83.3775, 33.9585), emptyList()),
            CacheTtl.HISTORY_MS,
        )
        application { module(services) }
        try {
            val body = LenientJson.parseToJsonElement(
                client.get("/api/history?lat=33.9585&lon=-83.3775&days=99").bodyAsText(),
            ).asObj()!!
            assertEquals("SEED", body.obj("meta")?.str("name"))
        } finally {
            services.close()
        }
    }

    @Test
    fun badParamsAndUnknownApiGetTheContractErrorShape() = healthChecks { http ->
        val bad = http.get("/api/current?lat=91&lon=40.7128")
        assertEquals(HttpStatusCode.BadRequest, bad.status)
        val error = LenientJson.parseToJsonElement(bad.bodyAsText()).asObj()!!
        assertEquals("bad_request", error.str("error"))
        assertTrue((error.str("message") ?: "").isNotBlank())

        val missing = http.get("/api/place")
        assertEquals(HttpStatusCode.BadRequest, missing.status)

        // The new endpoints validate lat/lon before any upstream call, too.
        assertEquals(HttpStatusCode.BadRequest, http.get("/api/history?lat=40.7&lon").status)
        assertEquals(HttpStatusCode.BadRequest, http.get("/api/tides").status)
        assertEquals(HttpStatusCode.BadRequest, http.get("/api/rivers?lat=400&lon=-81.8").status)
        assertEquals(HttpStatusCode.BadRequest, http.get("/api/pollen?lat=40.7").status)

        val unknown = http.get("/api/nope")
        assertEquals(HttpStatusCode.NotFound, unknown.status)
        assertEquals("not_found", LenientJson.parseToJsonElement(unknown.bodyAsText()).asObj()?.str("error"))
    }
}
