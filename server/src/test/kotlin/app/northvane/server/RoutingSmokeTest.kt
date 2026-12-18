package app.northvane.server

import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import java.io.File

/**
 * Wiring checks on the test host, offline: routes that need no upstream (health, meta, radar),
 * the contract's JSON error format, and the security headers. No network, no real ports.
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
        // No keys in this config: the SPA shows both sources as absent.
        assertEquals(false, meta.obj("keys")?.bool("owm"))
        assertEquals(false, meta.obj("keys")?.bool("airnow"))

        // The contract's CSP, with IEM as the only external origin.
        val csp = health.headers["Content-Security-Policy"].orEmpty()
        assertTrue("default-src 'self'" in csp)
        assertTrue("https://mesonet.agron.iastate.edu" in csp)
        assertTrue("frame-ancestors 'self'" in csp)
        assertEquals("nosniff", health.headers["X-Content-Type-Options"])
    }

    @Test
    fun radarClockNeedsNoUpstream() = healthChecks { http ->
        val response = http.get("/api/radar/times")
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

        val unknown = http.get("/api/nope")
        assertEquals(HttpStatusCode.NotFound, unknown.status)
        assertEquals("not_found", LenientJson.parseToJsonElement(unknown.bodyAsText()).asObj()?.str("error"))
    }
}
