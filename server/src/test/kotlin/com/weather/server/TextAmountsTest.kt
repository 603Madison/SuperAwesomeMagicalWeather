package com.weather.server

import com.weather.server.routes.pick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The forecast-text amount fallback (TextAmounts + the ForecastRoutes pick rule), pinned against
 * the live Barrington NH wording of 2026-12-23 that exposed the web reading a 1-2 inch coastal
 * rain event as dry: grid null/zero must not outrank prose that states an amount.
 */
class TextAmountsTest {

    @Test
    fun parsesTheBarringtonThursdayText() {
        val p = TextAmounts.parse(
            "Rain and patchy fog. Cloudy, with a high near 59. Southeast wind 15 to 20 mph, " +
                "with gusts as high as 40 mph. Chance of precipitation is 100%. New rainfall " +
                "amounts between 1 and 2 inches possible.",
        )
        // Mobile takes the range's stated upper bound, like GridData.enrichFromText.
        assertEquals(2.0, p.rainIn!!, 0.001)
        assertEquals(40.0, p.gustMph!!, 0.001)
        assertNull(p.snowIn)
        assertNull(p.iceIn)
    }

    @Test
    fun parsesSnowIceAndWordAmounts() {
        val p = TextAmounts.parse(
            "Snow accumulation of 6 to 10 inches possible, with ice accumulation of 0.1 of an inch. " +
                "rainfall amounts less than a tenth of an inch",
        )
        assertEquals(10.0, p.snowIn!!, 0.001)
        assertEquals(0.1, p.iceIn!!, 0.001)
        assertEquals(0.1, p.rainIn!!, 0.001) // "less than a tenth" resolves through the word table
    }

    @Test
    fun pickPrefersGridNumbersAndFallsBackToText() {
        assertEquals(20.0, pick(20.0, 50.8)!!, 0.001) // a real grid total wins
        assertEquals(50.8, pick(0.0, 50.8)!!, 0.001) // a zeroed grid defers to prose that says more
        assertEquals(0.0, pick(0.0, null)!!, 0.001) // zero with no prose IS the answer
        assertEquals(50.8, pick(null, 50.8)!!, 0.001) // a missing series says nothing
        assertNull(pick(null, null))
    }

    @Test
    fun textWithoutAmountsYieldsNothing() {
        val p = TextAmounts.parse("Mostly sunny, with a high near 31. West wind 5 to 10 mph.")
        assertNull(p.rainIn)
        assertNull(p.snowIn)
        assertNull(p.gustMph)
    }
}
