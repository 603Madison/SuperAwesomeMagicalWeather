package com.weather.server

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The /api/outages best-effort feed and the /api/forecast `past` series — the pure halves
 * (docs/server-api.md). The utility's payload shape is undocumented, so the parser is tested
 * on a MapLight-style sample with the region/count key variants it has shipped.
 */
class OutagesParseTest {
    private val lenient = Json { isLenient = true }

    @Test
    fun scanRegionsFindsNameCountPairsThroughNesting() {
        val feed = lenient.parseToJsonElement(
            """{"stats":{"lastUpdated":"...","regions":[
                 {"name":"Barrington","out":12,"total":9600},
                 {"region":"Portsmouth","customers":340,"customerstotal":41000},
                 {"name":"Madbury","currentOut":0},
                 {"name":"Ignored","noCountKey":3}
            ]}}""",
        )
        val regions = Outages.scanRegions(feed)
        assertEquals(3, regions.size)
        val barrington = regions.first { it.name == "Barrington" }
        assertEquals(12, barrington.customersOut)
        assertEquals(9600, barrington.customersTotal)
        assertEquals(340, regions.first { it.name == "Portsmouth" }.customersOut)
        assertEquals(0, regions.first { it.name == "Madbury" }.customersOut) // zero counts stay
    }

    @Test
    fun territoryGateKeepsForeignPlacesUnsupported() {
        assertTrue(inEversourceTerritory(43.07, -78.52).not()) // west New York — not Eversource
        assertTrue(inEversourceTerritory(43.22, -70.85)) // Portsmouth NH
        assertTrue(inEversourceTerritory(43.18, -71.29)) // Barrington NH
        assertTrue(inEversourceTerritory(33.95, -83.37).not()) // Athens GA
        assertTrue(inEversourceTerritory(44.5, -71.0).not()) // north of the line
    }

    @Test
    fun pastHoursKeepsOnlyRowsBeforeNowOldestLast() {
        val payload = lenient.parseToJsonElement(
            """{"hourly":{"time":["2026-12-27T06:00","2026-12-27T07:00","2026-12-27T08:00","2026-12-27T09:00"],
                "temperature_2m":[1.0,1.4,2.0,2.6],"precipitation":[6.0,8.5,4.0,0.0],
                "snowfall":[0.0,0.0,0.0,0.0],"rain":[6.0,8.5,4.0,0.0],
                "wind_speed_10m":[30.0,34.0,36.0,30.0],"wind_gusts_10m":[70.0,83.0,88.0,72.0],
                "wind_direction_10m":[30,35,40,45],"relative_humidity_2m":[95,96,97,98],
                "cloud_cover":[100,100,98,90],"weather_code":[65,65,63,1]}}""",
        )
        val rows = OpenMeteo.parsePastHours(payload, now = "2026-12-27T09:00", hours = 48)
        assertEquals(3, rows.size) // the 09:00 row is *now*, not past
        assertEquals("2026-12-27T06:00", rows.first().start)
        assertEquals(8.5, rows[1].precipMm!!, 1e-9)
        assertEquals(83.0, rows[1].windGustKph!!, 1e-9)
        assertEquals("rain", rows[0].condition) // 65 heavy rain
        assertEquals("rain", rows[1].condition) // 63 = moderate rain
        assertEquals(0.95, rows[0].humidity!!, 1e-9) // percents arrive as contract fractions
        assertEquals(40, rows.last().windDirection) // last kept row is 08:00; 09:00 ("now") is excluded
        assertNull(rows.last().start.takeIf { it >= "2026-12-27T09:00" })
    }

    @Test
    fun wmoConditionCoversRecapCodes() {
        assertEquals("clear", OpenMeteo.wmoCondition(0))
        assertEquals("snow", OpenMeteo.wmoCondition(73))
        assertEquals("freezing_rain", OpenMeteo.wmoCondition(66))
        assertEquals("fog", OpenMeteo.wmoCondition(45))
        assertEquals("thunderstorms", OpenMeteo.wmoCondition(95))
        assertEquals("unknown", OpenMeteo.wmoCondition(null))
        assertEquals("unknown", OpenMeteo.wmoCondition(199))
    }
}
