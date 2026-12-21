package com.weather.server

import com.weather.server.routes.DayPart
import com.weather.server.routes.rangeOf
import com.weather.server.routes.toDailyEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId

/** The contract's daily enrichment: maxGustKph, thunderProb, humidity/cloud ranges, part gust and precip. */
class DailyEnrichmentTest {
    private val zone = ZoneId.of("America/New_York")

    private fun period(
        start: String,
        end: String?,
        isDay: Boolean,
        tempC: Double?,
        windKph: Double?,
        humidityPercent: Double?,
        pop: Int?,
    ) = Period(
        name = if (isDay) "Day" else "Night",
        startText = start,
        start = OffsetDateTime.parse(start),
        end = end?.let { OffsetDateTime.parse(it) },
        isDaytime = isDay,
        temperatureC = tempC,
        condition = Condition.CLEAR,
        icon = null,
        iconIsDay = isDay,
        shortForecast = "Sunny",
        precipitationChance = pop,
        windKph = windKph,
        windDirection = "North",
        humidityPercent = humidityPercent,
        dewpointC = null,
    )

    private fun series(vararg hours: Triple<String, Double, Int>): GridSeries = GridSeries(
        hours.map { (start, value, lengthH) ->
            val from = Instant.parse(start)
            GridSeries.Entry(from, from.plusSeconds(3600L * lengthH), value)
        },
    )

    private val day = MergedDay(
        LocalDate.parse("2026-12-18"),
        day = period("2026-12-18T06:00:00-05:00", "2026-12-18T18:00:00-05:00", isDay = true, tempC = 9.4, windKph = 24.1, humidityPercent = null, pop = 40),
        night = period("2026-12-18T18:00:00-05:00", "2026-12-19T06:00:00-05:00", isDay = false, tempC = 1.1, windKph = 11.2, humidityPercent = null, pop = 30),
    )

    private val grid = NwsGridData(
        dewpoint = GridSeries.EMPTY,
        // One 15:00Z hourly period (10:00 local) says 40% while the grid says 55%: both count (contract).
        humidity = series(Triple("2026-12-18T11:00:00Z", 60.0, 1), Triple("2026-12-18T12:00:00Z", 55.0, 1), Triple("2026-12-18T13:00:00Z", 92.0, 1)),
        apparentTemperature = GridSeries.EMPTY,
        skyCover = series(Triple("2026-12-18T11:00:00Z", 10.0, 1), Triple("2026-12-18T12:00:00Z", 80.0, 1)),
        windDirection = GridSeries.EMPTY,
        windSpeed = GridSeries.EMPTY,
        windGust = series(Triple("2026-12-18T12:00:00Z", 30.0, 1), Triple("2026-12-18T14:00:00Z", 46.3, 1)),
        // 1.1 mm across the day period, 0.1 mm across the night one: daily total 1.2 (contract example).
        precipitation = series(Triple("2026-12-18T11:00:00Z", 1.1, 12), Triple("2026-12-18T23:00:00Z", 0.1, 6)),
        snow = GridSeries.EMPTY,
        ice = series(Triple("2026-12-18T11:00:00Z", 0.0, 24)),
        thunderChance = series(Triple("2026-12-18T13:00:00Z", 30.0, 1)),
    )

    @Test
    fun dailyFieldsDeriveFromHourlyPeriodsAndGridSeries() {
        val hourly = listOf(period("2026-12-18T10:00:00-05:00", "2026-12-18T11:00:00-05:00", isDay = true, tempC = 8.0, windKph = 33.0, humidityPercent = 40.0, pop = null))
        val entry = day.toDailyEntry(hourly, grid, zone, emptyMap())
        assertEquals(46.3, entry.maxGustKph!!, 0.001) // the grid's gust peak over 06:00→06:00 local
        // windMaxKph (contract, OutageEstimator): the hour's 33 beats both period winds (24.1/11.2).
        assertEquals(33.0, entry.windMaxKph!!, 0.001)
        assertEquals(30, entry.thunderProb)
        assertEquals(listOf(0.4, 0.92), entry.humidityRange) // the 40% period undercuts the grid's 55% floor
        assertEquals(listOf(0.1, 0.8), entry.cloudRange)
        assertEquals(1.2, entry.precipMm!!, 0.001)
        assertEquals(0.0, entry.iceMm!!, 0.001)
        // Day/night parts carry their own window's numbers now, too (contract example: 1.1 + 0.1).
        assertEquals(1.1, entry.day?.precipMm!!, 0.001)
        assertEquals(46.3, entry.day?.windGustKph!!, 0.001)
        assertEquals(0.1, entry.night?.precipMm!!, 0.001)
        assertNull(entry.night?.windGustKph) // no gust entries overlap the night window
    }

    @Test
    fun sustainedWindMaxFallsBackToTheDayPartsWhenHoursRunOut() {
        // Hourly periods stop at 36 h: later merged days take the higher of their day/night winds.
        val entry = day.toDailyEntry(emptyList(), grid, zone, emptyMap())
        assertEquals(24.1, entry.windMaxKph!!, 0.001)
        // Periods that cover the day but report no wind at all still fall back the same way.
        val calmHours = listOf(period("2026-12-18T10:00:00-05:00", "2026-12-18T11:00:00-05:00", isDay = true, tempC = 8.0, windKph = null, humidityPercent = null, pop = null))
        assertEquals(24.1, day.toDailyEntry(calmHours, grid, zone, emptyMap()).windMaxKph!!, 0.001)
        // And a windless everything stays null (contract: null when nothing reported).
        val windless = MergedDay(
            LocalDate.parse("2026-12-18"),
            day = period("2026-12-18T06:00:00-05:00", "2026-12-18T18:00:00-05:00", isDay = true, tempC = 9.0, windKph = null, humidityPercent = null, pop = null),
            night = period("2026-12-18T18:00:00-05:00", "2026-12-19T06:00:00-05:00", isDay = false, tempC = 1.0, windKph = null, humidityPercent = null, pop = null),
        )
        assertNull(windless.toDailyEntry(emptyList(), grid, zone, emptyMap()).windMaxKph)
    }

    @Test
    fun missingGridKeepsEveryDerivedFieldNull() {
        val entry = day.toDailyEntry(emptyList(), null, zone, emptyMap())
        assertNull(entry.maxGustKph)
        assertNull(entry.thunderProb)
        assertNull(entry.humidityRange)
        assertNull(entry.cloudRange)
        assertNull(entry.precipMm)
        assertNull(entry.iceMm)
        assertNull(entry.day?.precipMm)
        // windMaxKph comes from the periods, not the grid, so it survives without one.
        assertEquals(24.1, entry.windMaxKph!!, 0.001)
        // The part windows still work without a grid: text carries through, numbers stay null.
        assertEquals("Sunny", (entry.day as DayPart).text)
    }

    @Test
    fun rangeOfOneSampleIsAFloorAndCeilingPair() {
        assertEquals(listOf(0.5, 0.5), rangeOf(listOf(0.5)))
        assertNull(rangeOf(emptyList()))
    }

    @Test
    fun dayPartGustNeverSitsBelowItsOwnWind() {
        // A reporting slip (gust under the steady wind) keeps the higher number, like the hourly rows.
        val windyDay = MergedDay(
            LocalDate.parse("2026-12-18"),
            day = period("2026-12-18T06:00:00-05:00", "2026-12-18T18:00:00-05:00", isDay = true, tempC = 9.0, windKph = 50.0, humidityPercent = null, pop = null),
            night = null,
        )
        // NwsGridData is a plain class: build the gentle-gust grid from scratch (all but windGust empty).
        val gentleGusts = NwsGridData(
            GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY,
            GridSeries.EMPTY, series(Triple("2026-12-18T12:00:00Z", 20.0, 1)), GridSeries.EMPTY,
            GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY,
        )
        val entry = windyDay.toDailyEntry(emptyList(), gentleGusts, zone, emptyMap())
        assertEquals(50.0, entry.day?.windGustKph!!, 0.001)
        assertTrue(entry.night == null)
    }
}
