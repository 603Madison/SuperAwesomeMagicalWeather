package app.northvane.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The contract's parameter rules: required, in range, at most four decimals. */
class ParamsTest {
    @Test
    fun acceptsPlainCoordinates() {
        assertEquals(40.7128, Params.lat("40.7128"), 0.0001)
        assertEquals(-81.83, Params.lon("-81.83"), 0.0001)
        assertEquals(90.0, Params.lat("90"), 0.0001)
        assertEquals(-180.0, Params.lon("-180"), 0.0001)
    }

    @Test
    fun rejectsOutOfRangeAndOverPrecise() {
        assertBadRequest { Params.lat("91") }
        assertBadRequest { Params.lat("-90.0001") }
        assertBadRequest { Params.lon("181") }
        assertBadRequest { Params.lat("40.12345") } // five decimals is one too many
        assertBadRequest { Params.lat("north") }
        assertBadRequest { Params.lat(null) }
        assertBadRequest { Params.lon("") }
    }

    @Test
    fun cacheKeysAreCanonicalFourDecimal() {
        // Same rounding as GeoPoint.nwsKey(): the cache and the NWS request share one shape.
        assertEquals("40.7128,-81.83", Params.key(40.7128, -81.83))
        assertEquals("40,-81", Params.key(40.0, -81.0))
        assertEquals("0,0", Params.key(-0.00001, 0.00001))
    }

    @Test
    fun geocodePutsUsAndCanadaFirstAndHandlesTypedCoordinates() {
        val fixture = """
        { "results": [
          {"name":"Berlin","latitude":52.52,"longitude":13.40,"country_code":"DE","country":"Germany"},
          {"name":"Berlin","latitude":40.56,"longitude":-81.83,"admin1":"Ohio","country_code":"US","country":"United States"},
          {"name":"Berlin","latitude":49.42,"longitude":-70.50,"country_code":"CA","country":"Canada"}
        ] }
        """
        val results = OpenMeteo.parseGeo(LenientJson.parseToJsonElement(fixture))
        assertEquals(listOf("US", "CA", "DE"), results.map { it.countryCode })
        assertEquals("Ohio", results.first().admin1)
        // "lat, lon" answers itself (mobile DesktopPlaceSearch parity).
        val typed = OpenMeteo.geoSearchCoords("40.56, -81.83")!!
        assertEquals(40.56, typed.lat, 0.0001)
        assertEquals("-81.83", Params.plainDecimal(typed.lon, 4))
        assertTrue(OpenMeteo.geoSearchCoords("berlin") == null)
    }

    private fun assertBadRequest(block: () -> Unit) {
        val error = assertThrows(ApiError::class.java, block)
        assertEquals("bad_request", error.code)
    }
}
