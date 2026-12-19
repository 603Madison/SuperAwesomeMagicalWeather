package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/** USGS latest-continuous grouping, freshness cuts, metric conversion, distance order, stage change. */
class RiversGagesTest {
    private val now = Instant.parse("2026-12-19T01:00:00Z")

    private val fixture = """
    {"features": [
      {"properties":{"monitoring_location_id":"USGS-02215000","parameter_code":"00065","time":"2026-12-19T00:00:00+00:00","value":"4.30","unit_of_measure":"ft"},
       "geometry":{"coordinates":[-83.40,33.96]}},
      {"properties":{"monitoring_location_id":"USGS-02215000","parameter_code":"00065","time":"2026-12-19T00:45:00+00:00","value":"4.38","unit_of_measure":"ft"},
       "geometry":{"coordinates":[-83.40,33.96]}},
      {"properties":{"monitoring_location_id":"USGS-02215000","parameter_code":"00060","time":"2026-12-19T00:30:00+00:00","value":"93.5","unit_of_measure":"ft^3/s"},
       "geometry":{"coordinates":[-83.40,33.96]}},
      {"properties":{"monitoring_location_id":"USGS-02217475","parameter_code":"00060","time":"2026-12-19T00:30:00+00:00","value":"218","unit_of_measure":"ft^3/s"},
       "geometry":{"coordinates":[-83.56,33.84]}},
      {"properties":{"monitoring_location_id":"USGS-02217475","parameter_code":"00010","time":"2026-12-19T00:30:00+00:00","value":"15.2","unit_of_measure":"deg C"},
       "geometry":{"coordinates":[-83.56,33.84]}},
      {"properties":{"monitoring_location_id":"USGS-02219999","parameter_code":"00010","time":"2026-12-19T00:30:00+00:00","value":"16.0","unit_of_measure":"deg C"},
       "geometry":{"coordinates":[-83.38,33.96]}},
      {"properties":{"monitoring_location_id":"USGS-02200000","parameter_code":"00065","time":"2026-12-15T00:30:00+00:00","value":"9.9","unit_of_measure":"ft"},
       "geometry":{"coordinates":[-83.38,33.96]}}
    ]}
    """

    @Test
    fun groupsByGageSortedByDistanceAndDropsSilentSites() {
        val sites = Rivers.parseLatest(LenientJson.parseToJsonElement(fixture), 33.9585, -83.3775, now)
        // Nearest first; the temperature-only gauge (02219999) and the four-day-silent one drop (mobile rule).
        assertEquals(listOf("USGS-02215000", "USGS-02217475"), sites.map { it.id })
        val hickey = sites.first()
        assertEquals(1.335, hickey.stageM!!, 0.001) // 4.38 ft, latest row wins over 4.30
        assertEquals(2.648, hickey.dischargeCms!!, 0.001) // 93.5 cfs → m³/s
        assertNull(hickey.waterTempC)
        assertEquals(Instant.parse("2026-12-19T00:45:00Z"), hickey.observedAt)
        assertEquals(2.1, hickey.distanceKm, 0.4) // Hickey Run W of town
        assertEquals(20.0, sites[1].distanceKm, 2.0) // and it sorts after the nearest
        assertEquals(15.2, sites[1].waterTempC!!, 0.001) // deg C passes through
    }

    @Test
    fun stageChangeIsLastMinusFirstOfTheSeries() {
        val series = """
        {"features":[
          {"properties":{"time":"2026-12-18T20:00:00+00:00","value":"4.40"}},
          {"properties":{"time":"2026-12-18T19:30:00+00:00","value":"4.43"}},
          {"properties":{"time":"2026-12-18T21:00:00+00:00","value":"4.35"}}
        ]}
        """
        assertEquals(-0.08, Rivers.parseChange(LenientJson.parseToJsonElement(series))!!, 0.0001)
        // A single point is not a change; mobile returns null for it too.
        assertNull(Rivers.parseChange(LenientJson.parseToJsonElement(
            """{"features":[{"properties":{"time":"2026-12-18T20:00:00+00:00","value":"4.40"}}]}""",
        )))
    }

    @Test
    fun unitDialectsNormalizeAtTheDoor() {
        assertEquals(1.0, Rivers.toMetric("ft", 3.28084), 0.001)
        assertEquals(1.0, Rivers.toMetric("m", 1.0), 0.0001)
        assertEquals(1.0, Rivers.toMetric("m^3/s", 1.0), 0.0001)
        assertEquals(0.0, Rivers.toMetric("deg F", 32.0), 0.0001)
        assertEquals(8.9, Rivers.toMetric("deg C", 8.9), 0.0001)
    }
}
