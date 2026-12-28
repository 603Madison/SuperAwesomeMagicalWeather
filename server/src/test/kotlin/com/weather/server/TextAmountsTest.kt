package com.weather.server

import com.weather.server.routes.pick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The forecast-text amount fallback (TextAmounts + the ForecastRoutes pick rule), pinned against
 * the live Barrington NH wording of 2026-12-23 that exposed the web reading a 1-2 inch coastal
 * rain event as dry: grid null/zero must not outrank prose that promises an amount. The cases
 * mirror core's ForecastDetailsTest (GridData.enrichFromText), so phone and web read the same
 * numbers; since 2026-12-28 the prose is a best estimate, not an upper bound.
 */
class TextAmountsTest {

    private fun rainMm(day: String, night: String? = null, grid: Double? = null) =
        pick(grid, TextAmounts.parse(day, night).rain?.map(Units::inchesToMm))

    @Test
    fun parsesTheBarringtonThursdayText() {
        val p = TextAmounts.parse(
            "Rain and patchy fog. Cloudy, with a high near 59. Southeast wind 15 to 20 mph, " +
                "with gusts as high as 40 mph. Chance of precipitation is 100%. New rainfall " +
                "amounts between 1 and 2 inches possible.",
        )
        // The range's midpoint, like GridData.enrichFromText; the floor is its low end.
        assertEquals(1.5, p.rainIn!!, 0.001)
        assertEquals(1.0, p.rain!!.floor, 0.001)
        assertEquals(40.0, p.gustMph!!, 0.001)
        assertNull(p.snowIn)
        assertNull(p.iceIn)
    }

    @Test
    fun theBarringtonGridZeroIsFilledWithTheMidpoint() {
        // core: textFillsGridStampedDaysButNeverOutranksRealNumbers — 1.5 in = 38.1 mm.
        val text = "Rain. Chance of precipitation is 100%. New rainfall amounts between 1 and 2 inches possible."
        assertEquals(38.1, rainMm(text, grid = 0.0)!!, 0.1)
        assertEquals(5.0, rainMm(text, grid = 5.0)!!, 0.01) // a real grid total wins
    }

    @Test
    fun readsDayAndNightPeriodsLikeCore() {
        // core: readsNumbersFromForecastTextAsFallback.
        val p = TextAmounts.parse(
            "Snow. High near 31. Northeast wind 15 to 25 mph, with gusts as high as 45 mph. " +
                "New snow accumulation of 6 to 10 inches possible.",
            "Snow and freezing rain. New ice accumulation of around 0.1 of an inch possible. " +
                "New snow accumulation of around one inch possible.",
        )
        assertEquals(45.0, p.gustMph!!, 0.001)
        assertEquals(228.6, Units.inchesToMm(p.snowIn!!), 0.1) // 6–10 in by day (8) + around 1 in at night
        assertEquals(2.54, Units.inchesToMm(p.iceIn!!), 0.01)

        val rain = TextAmounts.parse("Showers likely. New rainfall amounts between a quarter and half of an inch possible.")
        assertEquals(9.525, Units.inchesToMm(rain.rainIn!!), 0.01) // 0.375 in, the midpoint
    }

    /** core: proseAmountsAreBestEstimatesNotUpperBounds (2026-12-28 review). */
    @Test
    fun proseAmountsAreBestEstimatesNotUpperBounds() {
        // "less than one inch" is a 0–1 in range: half an inch, not a full one.
        assertEquals(12.7, rainMm("Rain. Rainfall amounts of less than one inch possible.")!!, 0.01)
        assertEquals(12.7, rainMm("Rain. Rainfall amounts of up to one inch possible.")!!, 0.01)
        assertEquals(50.8, rainMm("Rain. Rainfall amounts of around two inches possible.")!!, 0.01)
        assertEquals(38.1, rainMm("Rain. Rainfall amounts of 1 to 2 inches possible.")!!, 0.01)
        // The same statement repeated inside one period counts once...
        assertEquals(38.1, rainMm("Rain. Rainfall amounts between 1 and 2 inches possible. New rainfall amounts between 1 and 2 inches possible.")!!, 0.01)
        // ...while the day and night periods are separate amounts and add.
        assertEquals(76.2, rainMm("Rain. New rainfall amounts between 1 and 2 inches possible.", night = "Rain. New rainfall amounts between 1 and 2 inches possible.")!!, 0.01)
        // A grid zero agrees with "less than": it stays zero. It is filled only when the prose
        // promises a real amount (the Barrington rule, above).
        assertEquals(0.0, rainMm("Rain. Rainfall amounts of less than a tenth of an inch possible.", grid = 0.0)!!, 1e-9)
        assertEquals(1.27, rainMm("Rain. Rainfall amounts of less than a tenth of an inch possible.", grid = null)!!, 0.01)

        val snow = TextAmounts.parse("Snow. New snow accumulation of less than one inch possible.")
        assertEquals(0.0, pick(0.0, snow.snow?.map(Units::inchesToMm))!!, 1e-9)
        val ice = TextAmounts.parse("Freezing rain. New ice accumulation of less than 0.1 of an inch possible.")
        assertEquals(1.27, pick(null, ice.ice?.map(Units::inchesToMm))!!, 0.01)
    }

    @Test
    fun parsesSnowIceAndWordAmounts() {
        val p = TextAmounts.parse(
            "Snow accumulation of 6 to 10 inches possible, with ice accumulation of 0.1 of an inch. " +
                "rainfall amounts less than a tenth of an inch",
        )
        assertEquals(8.0, p.snowIn!!, 0.001) // the 6–10 midpoint
        assertEquals(0.1, p.iceIn!!, 0.001)
        assertEquals(0.05, p.rainIn!!, 0.001) // "less than a tenth" resolves through the word table, then halves
        assertEquals(0.0, p.rain!!.floor, 0.001)
    }

    @Test
    fun pickPrefersGridNumbersAndFallsBackToText() {
        val twoInches = TextAmounts.Stated(50.8, 50.8)
        assertEquals(20.0, pick(20.0, twoInches)!!, 0.001) // a real grid total wins
        assertEquals(50.8, pick(0.0, twoInches)!!, 0.001) // a zeroed grid defers to prose that promises more
        assertEquals(0.0, pick(0.0, TextAmounts.Stated(1.27, 0.0))!!, 0.001) // ...but not to "less than"
        assertEquals(0.0, pick(0.0, null)!!, 0.001) // zero with no prose IS the answer
        assertEquals(50.8, pick(null, twoInches)!!, 0.001) // a missing series says nothing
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
