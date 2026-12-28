package com.weather.server

import com.weather.server.routes.fieldKey
import com.weather.server.routes.lattice
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * /api/field plumbing, offline: the multi-point parser's positional mapping (row-major, nulls
 * kept), the near-square lattice math, and the route's validation and cache behaviour — the
 * same seeded-cache trick RoutingSmokeTest uses for the radar clock.
 */
class FieldRoutesTest {

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun parseMapsArrayAnswersByPositionAndKeepsNulls() {
        val answer = json.parseToJsonElement(
            """[{"hourly":{"wind_speed_10m":[10,20,null],"wind_direction_10m":[200,210,220]}},
               |{"hourly":{"wind_speed_10m":[30,"-",50],"wind_direction_10m":[230,240,250]}}]""".trimMargin(),
        )
        val values = OpenMeteo.parseFieldPoints(answer, "wind_speed_10m", 1)
        assertEquals(listOf(20.0, null), values) // index 1 of each location; null and "-" drop out
        val dirs = OpenMeteo.parseFieldPoints(answer, "wind_direction_10m", 2)
        assertEquals(listOf(220.0, 250.0), dirs)
    }

    @Test
    fun parseAcceptsSingleObjectAnswers() {
        val answer = json.parseToJsonElement("""{"hourly":{"temperature_2m":[3,4,5]}}""")
        assertEquals(listOf(4.0), OpenMeteo.parseFieldPoints(answer, "temperature_2m", 1))
        // A missing series reads as one null cell, never a crash.
        assertNull(OpenMeteo.parseFieldPoints(answer, "nope", 1).first())
    }

    @Test
    fun latticeStaysNearSquareAndBounded() {
        // 0.6° lon × 0.5° lat around 43°N: cells square-ish, rows fewer than columns.
        val g = lattice(-71.2, 42.9, -70.6, 43.4, 12)
        assertEquals(12, g.nx)
        assertEquals(14, g.ny)
        // A tall box still caps the point budget at 400.
        val tall = lattice(-80.0, 30.0, -70.0, 45.0, 24)
        assertEquals(true, tall.nx * tall.ny <= 400)
    }

    @Test
    fun routeValidatesAndAnswersFromCache() = testApplication {
        val services = Services(ServerConfig(dataDir = java.io.File("."), port = 0))
        application { module(services) }
        try {
            assertEquals(400, client.get("/api/field?var=vibes&bbox=-71,42,-70,43").status.value)
            assertEquals(400, client.get("/api/field?var=wind&bbox=nope").status.value)

            // Requested -71.1,42.9,-70.6,43.4 → cached and answered as its quarter-degree box.
            val (minLon, minLat, maxLon, maxLat) = listOf(-71.25, 42.75, -70.5, 43.5)
            val shape = lattice(minLon, minLat, maxLon, maxLat, 18)
            services.cache.put(
                fieldKey("temp", minLon, minLat, maxLon, maxLat, 0, shape),
                FieldBody("temp", "°C", shape.nx, shape.ny, listOf(minLon, minLat, maxLon, maxLat), 0,
                    List(shape.nx * shape.ny) { 3.0 }, null, 3.0, 3.0, "open-meteo"),
                CacheTtl.FIELD_MS,
            )
            val ok = client.get("/api/field?var=temp&bbox=-71.1,42.9,-70.6,43.4")
            assertEquals(200, ok.status.value)
            val body = LenientJson.parseToJsonElement(ok.bodyAsText()).asObj()!!
            assertEquals("temp", body.str("var"))
            assertEquals(shape.nx, body.int("nx"))
            assertEquals(3.0, body.dbl("min")!!, 0.001)
            // A neighbouring viewport inside the same quarter-degree box shares the entry, and
            // both are told the box that was sampled — not the first visitor's viewport.
            val near = LenientJson.parseToJsonElement(client.get("/api/field?var=temp&bbox=-71.13,42.81,-70.52,43.38").bodyAsText()).asObj()!!
            assertEquals("[-71.25,42.75,-70.5,43.5]", near["bbox"].toString())
        } finally {
            services.close()
        }
    }
}
