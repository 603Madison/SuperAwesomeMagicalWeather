package app.northvane.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Ports of the mobile nws/NwsIcons.kt behaviors, plus the contract's structured icon form. */
class NwsIconsTest {
    @Test
    fun parsesCodesPopAndDayNight() {
        val parsed = NwsIcons.parse("https://api.weather.gov/icons/land/day/tsra_sct,40/rain,60?size=medium")
        require(parsed != null)
        assertTrue(parsed.icon.isDay)
        assertEquals(listOf(IconCodeOut("tsra_sct", 40), IconCodeOut("rain", 60)), parsed.icon.codes)
        // The higher rank wins, as on mobile: thunderstorm (16) over rain (11).
        assertEquals(Condition.THUNDERSTORM, parsed.condition)
        assertEquals("thunderstorm", parsed.condition.slug)
    }

    @Test
    fun nightFlagAndMissingPop() {
        val parsed = NwsIcons.parse("https://api.weather.gov/icons/land/night/skc")!!
        assertFalse(parsed.icon.isDay)
        assertEquals(listOf(IconCodeOut("skc", null)), parsed.icon.codes)
        assertEquals(Condition.CLEAR, parsed.condition)
    }

    @Test
    fun codesRankWintryMixAndFoldPartlyCloudy() {
        // snow (12) vs rain_snow (13): the wintry mix is more significant.
        val mixed = NwsIcons.parse("https://api.weather.gov/icons/land/day/snow/rain_snow")!!
        assertEquals(Condition.RAIN_SNOW, mixed.condition)
        assertEquals("wintry_mix", mixed.condition.slug)
        // The contract's vocabulary folds partly and mostly cloudy; the code stays in icon.codes.
        assertEquals("mostly_cloudy", NwsIcons.parse("https://api.weather.gov/icons/land/day/sct")!!.condition.slug)
        assertEquals("cloudy", NwsIcons.parse("https://api.weather.gov/icons/land/day/ovc")!!.condition.slug)
        assertEquals("mostly_clear", NwsIcons.parse("https://api.weather.gov/icons/land/day/few")!!.condition.slug)
    }

    @Test
    fun unknownAndBadUrls() {
        assertNull(NwsIcons.parse(null))
        assertNull(NwsIcons.parse(""))
        assertNull(NwsIcons.parse("https://example.com/not-an-icon"))
        val parsed = NwsIcons.parse("https://api.weather.gov/icons/land/day/notacode")!!
        assertEquals(Condition.UNKNOWN, parsed.condition)
        assertEquals("unknown", parsed.condition.slug)
    }

    @Test
    fun windCodesAndTextFallback() {
        assertEquals(Condition.WINDY, NwsIcons.conditionForCode("wind_bkn"))
        assertEquals("wind", Condition.WINDY.slug)
        assertEquals(Condition.THUNDERSTORM, Condition.fromText("Chance Showers And Thunderstorms"))
        assertEquals(Condition.SNOW, Condition.fromText("Light Snow"))
        assertEquals(Condition.UNKNOWN, Condition.fromText(null))
    }
}
