package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** ACIS gridded rows: the contract's −999 rule, °F→°C, inches→mm, snow inches→cm, date pass-through. */
class AcisParseTest {
    private val fixture = """
    {
      "meta": {"name": "ATHENS 5 N", "ll": [-83.375, 33.958333], "elev": 800},
      "data": [
        ["2026-12-17", 49, 25, 0.00, 0],
        ["2026-12-18", "46", "25", "T", "0.5"],
        ["2026-12-19", -999, -999, -999, -999]
      ]
    }
    """

    @Test
    fun convertsUnitsAndDropsMissingRows() {
        val body = Acis.parse(LenientJson.parseToJsonElement(fixture))
        assertEquals("ATHENS 5 N", body.meta.name)
        assertEquals(-83.375, body.meta.lon!!, 0.0001) // ll is [lon, lat] (mobile parseSnowDepth)
        assertEquals(33.9583, body.meta.lat!!, 0.0001)
        // The all-(-999) in-progress row drops out; ACIS's T (trace) is not a number, like mobile.
        assertEquals(listOf("2026-12-17", "2026-12-18"), body.days.map { it.date })
        val (wed, thu) = body.days
        assertEquals(9.4, wed.maxTC!!, 0.001) // 49 °F
        assertEquals(-3.9, wed.minTC!!, 0.001) // 25 °F
        assertEquals(0.0, wed.precipMm!!, 0.001) // inches → mm keeps the zero
        assertEquals(0.0, wed.snowCm!!, 0.001)
        assertEquals(7.8, thu.maxTC!!, 0.001) // quoted numbers parse too
        assertNull(thu.precipMm) // "T"
        assertEquals(1.3, thu.snowCm!!, 0.001) // 0.5 in → 1.27 cm
    }

    @Test
    fun snowColumnAbsenceIsNullNotZero() {
        // The retry shape: rows stop at pcpn when ACIS refused the snow element.
        val body = Acis.parse(LenientJson.parseToJsonElement(
            """{"meta":{"name":"X"},"data":[["2026-12-18",50,30,0.12]]}""",
        ))
        assertEquals(3.05, body.days.single().precipMm!!, 0.001)
        assertNull(body.days.single().snowCm)
    }

    @Test
    fun acisErrorJsonMeansNoCoverage() {
        val error = assertThrows(ApiError::class.java) {
            Acis.parse(LenientJson.parseToJsonElement("""{"error":"Point is not within any grid"}"""))
        }
        assertEquals("no_coverage", error.code)
    }

    @Test
    fun noUsableDaysIsNotHistory() {
        val error = assertThrows(ApiError::class.java) {
            Acis.parse(LenientJson.parseToJsonElement("""{"meta":{"name":"OCEAN"},"data":[["2026-12-18","M","M","M"]]}"""))
        }
        assertEquals("no_coverage", error.code)
    }
}
