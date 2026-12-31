package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The contract's metric conversions, mirroring the mobile core's JsonExt.quant semantics. */
class ObservationUnitsTest {
    private val json = """
    {
      "properties": {
        "timestamp": "2026-12-18T20:53:00-05:00",
        "textDescription": "Mostly Cloudy",
        "icon": "https://api.weather.gov/icons/land/night/bkn?size=medium",
        "stationName": "Athens Ben Epps Airport",
        "temperature": {"value": 45.0, "unitCode": "wmoUnit:degF"},
        "relativeHumidity": {"value": 62.0, "unitCode": "wmoUnit:percent"},
        "dewpoint": {"value": null, "unitCode": "wmoUnit:degC"},
        "windSpeed": {"value": 10.0, "unitCode": "wmoUnit:m_s-1"},
        "windGust": null,
        "windDirection": {"value": 290.0, "unitCode": "wmoUnit:degree_(angle_N)"},
        "barometricPressure": {"value": 102130.0, "unitCode": "wmoUnit:Pa"},
        "visibility": {"value": 16093.0, "unitCode": "wmoUnit:m"},
        "precipitationLastHour": {"value": 0.0, "unitCode": "wmoUnit:mm"}
      }
    }
    """

    @Test
    fun convertsAllUnitsToMetricAndKeepsMissingNull() {
        val obs = NwsApi.parseObservation(LenientJson.parseToJsonElement(json), null)
        assertEquals(7.2222, obs.temperatureC!!, 0.001) // °F → °C
        assertEquals(62.0, obs.humidityPercent!!, 0.001) // percent kept; the body fractionates it
        assertEquals(36.0, obs.windSpeedKph!!, 0.001) // m/s → km/h
        assertEquals(290.0, obs.windDirectionDeg!!, 0.001)
        assertEquals(1021.3, obs.pressureHpa!!, 0.001) // Pa → hPa
        assertEquals(16.093, obs.visibilityKm!!, 0.001) // m → km
        assertEquals(0.0, obs.precipitationMm!!, 0.001)
        // A null quantitative value and an absent object both come out null, never a guess.
        assertNull(obs.dewpointC)
        assertNull(obs.windGustKph)
        assertEquals("Athens Ben Epps Airport", obs.stationName)
        assertEquals(Condition.MOSTLY_CLOUDY, obs.condition)
        assertTrue(!obs.isDaytime)
    }

    @Test
    fun literalUnknownDescriptionIsFiltered() {
        // The owner's Pease AFB case: NWS's textDescription is the word "Unknown" for sparse
        // aviation obs; /api/current must emit null so the web hero falls back to the icon-derived
        // condition instead of printing "Unknown" under the temperature.
        val obs = NwsApi.parseObservation(
            LenientJson.parseToJsonElement(json.replace("\"Mostly Cloudy\"", "\"Unknown\"")),
            "KAhE",
        )
        assertNull(obs.text)
        assertEquals(Condition.MOSTLY_CLOUDY, obs.condition) // the bkn icon still speaks
    }

    @Test
    fun bareFahrenheitUnitCodeAlsoConverts() {
        // Some feeds use "unit:°F" rather than "wmoUnit:degF" (docs/server-api.md).
        val obs = NwsApi.parseObservation(
            LenientJson.parseToJsonElement("""{"properties":{"temperature":{"value":32.0,"unitCode":"unit:°F"}}}"""),
            "KAhE",
        )
        assertEquals(0.0, obs.temperatureC!!, 0.0001)
        // No icon, no text: condition falls back to unknown, and the station name to the caller's.
        assertEquals(Condition.UNKNOWN, obs.condition)
        assertEquals("KAhE", obs.stationName)
    }

    @Test
    fun feelsLikeUsesTheNwsFormulas() {
        // Cold with wind: wind chill must sit below the air temperature.
        val chilly = Units.feelsLikeC(-5.0, 80.0, 30.0)
        assertTrue(chilly < -5.0)
        // Hot and humid: heat index above the air temperature.
        val muggy = Units.feelsLikeC(35.0, 80.0, 5.0)
        assertTrue(muggy > 35.0)
        assertEquals(180.0, Units.compassToDegrees("S")!!, 0.001) // abbreviation
        assertEquals(180.0, NwsApi.windDirectionDegrees("South")!!, 0.001) // NWS's full word
    }

    @Test
    fun validTimeIntervalsAndProportionalSums() {
        val (start, end) = NwsGridData.parseValidTime("2026-10-29T04:00:00+00:00/PT2H")!!
        assertEquals("2026-10-29T04:00:00Z", start.toString())
        assertEquals("2026-10-29T06:00:00Z", end.toString())
        assertNull(NwsGridData.parseValidTime("not an interval"))
        // Half the interval overlaps the query window: half the accumulation counts (GridData.kt).
        val series = GridSeries(listOf(GridSeries.Entry(start, end, 10.0)))
        val from = java.time.Instant.parse("2026-10-29T05:00:00Z")
        val to = java.time.Instant.parse("2026-10-29T07:00:00Z")
        assertEquals(5.0, series.sum(from, to)!!, 0.001)
        assertEquals(10.0, series.at(java.time.Instant.parse("2026-10-29T05:30:00Z"))!!, 0.001)
        assertNull(series.at(end)) // half-open, like the mobile series
    }
}
