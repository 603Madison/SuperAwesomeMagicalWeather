package app.northvane.weather.ui.home

import androidx.compose.ui.graphics.Color
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.ClosureBand
import app.northvane.core.outlook.DriveLevel
import app.northvane.core.time.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The storm card's pure logic (issue #26), tested on a plain JVM: the 36 h trigger scan, the
 * wind-run scanner and the chip color mappings. The layout itself is reviewed via the app's
 * screenshot tests.
 */
class StormCard2Test {
    private val now = Instant.parse("2026-01-15T05:00:00Z")

    private fun hour(hoursAhead: Int, snowMm: Double? = null, rainMm: Double? = null, iceMm: Double? = null, gustKph: Double? = null) =
        HourlyForecast(
            time = now.plusSeconds(hoursAhead * 3600L),
            temperatureC = -4.0,
            condition = WeatherCondition.SNOW,
            isDaytime = false,
            shortForecast = null,
            precipitationChance = null,
            windSpeedKph = null,
            windDirection = null,
            humidityPercent = null,
            windGustKph = gustKph,
            precipitationMm = rainMm,
            snowMm = snowMm,
            iceMm = iceMm,
        )

    private fun coming(vararg hours: HourlyForecast) = StormV2.coming(StormV2.window(hours.toList(), now))

    @Test
    fun snowDepthEdge() {
        assertFalse(coming(hour(1, snowMm = 49.0))) // 4.9 cm: stays the quiet totals card
        assertTrue(coming(hour(1, snowMm = 50.0))) // 5 cm (2 in) triggers
    }

    @Test
    fun liquidEdge() {
        assertFalse(coming(hour(1, rainMm = 12.6)))
        assertTrue(coming(hour(1, rainMm = 12.7))) // 0.5 in
    }

    @Test
    fun iceEdge() {
        assertFalse(coming(hour(1, iceMm = 2.4)))
        assertTrue(coming(hour(1, iceMm = 2.5))) // 0.1 in
    }

    @Test
    fun gustEdge() {
        assertFalse(coming(hour(1, gustKph = 63.9)))
        assertTrue(coming(hour(1, gustKph = 64.0))) // 40 mph
    }

    @Test
    fun totalsAccumulateAcrossTheWindow() {
        // Six quiet 1 cm/h hours add to 6 cm: a storm, though no single hour triggers.
        assertTrue(StormV2.coming((1..6).map { hour(it, snowMm = 10.0) }))
    }

    @Test
    fun scanCutsAtThirtySixHours() {
        assertTrue(coming(hour(35, gustKph = 80.0)))
        assertFalse(coming(hour(36, gustKph = 80.0))) // the window is < now + 36 h
        assertFalse(coming(hour(-2, snowMm = 100.0))) // the current hour already passed
    }

    @Test
    fun windowLineSpansTriggerHours() {
        val hours = listOf(hour(2, gustKph = 65.0), hour(3, snowMm = 20.0), hour(5, rainMm = 13.0))
        val line = StormV2.windowLine(hours)
        assertEquals(now.plusSeconds(2 * 3600), line?.first)
        assertEquals(now.plusSeconds(6 * 3600), line?.second) // end-exclusive: through 5 o'clock
    }

    @Test
    fun windowLineFallsBackToWetHours() {
        // No hour triggers on its own, but snow in the air is notable: the window spans the band.
        val hours = (3..8).map { hour(it, snowMm = 10.0) }
        val line = StormV2.windowLine(hours)
        assertEquals(now.plusSeconds(3 * 3600), line?.first)
        assertEquals(now.plusSeconds(9 * 3600), line?.second)
        // A dry, calm hour between two notable ones keeps the span whole (matches web's stormSpan).
        val gapped = listOf(hour(1, snowMm = 2.0), hour(2), hour(4, gustKph = 45.0))
        assertEquals(now.plusSeconds(1 * 3600), StormV2.windowLine(gapped)?.first)
        assertEquals(now.plusSeconds(5 * 3600), StormV2.windowLine(gapped)?.second)
    }

    @Test
    fun gustRunsTakeTheLongestStreakPerThreshold() {
        val hours = listOf(
            hour(0), hour(1, gustKph = 45.0), hour(2, gustKph = 50.0), hour(3, gustKph = 20.0),
            hour(4, gustKph = 70.0), hour(5, gustKph = 66.0), hour(6, gustKph = 71.0), hour(7, gustKph = 10.0),
        )
        val slow = StormV2.gustRun(hours, 40)!!
        assertEquals(3, slow.hours) // the 70/66/71 block beats the 45/50 one
        assertEquals(now.plusSeconds(4 * 3600), slow.from)
        assertEquals(now.plusSeconds(7 * 3600), slow.to)
        val fast = StormV2.gustRun(hours, 64)!!
        assertEquals(3, fast.hours)
        assertEquals(now.plusSeconds(4 * 3600), fast.from)
    }

    @Test
    fun gustRunAbsentWhenCalm() {
        assertNull(StormV2.gustRun(listOf(hour(1, gustKph = 39.9)), 40))
        // A run cut short of the list end still closes at the last over-threshold hour.
        val trailing = StormV2.gustRun(listOf(hour(1, gustKph = 65.0), hour(2, gustKph = 66.0)), 64)!!
        assertEquals(2, trailing.hours)
        assertEquals(now.plusSeconds(3 * 3600), trailing.to)
    }

    @Test
    fun closureBandColors() {
        assertEquals(Color.Transparent, closureColor(ClosureBand.NONE))
        assertEquals(Color(0xFFE0A800), closureColor(ClosureBand.POSSIBLE))
        assertEquals(Color(0xFFEF6C00), closureColor(ClosureBand.LIKELY))
        assertEquals(Color(0xFFD32F2F), closureColor(ClosureBand.SHUT))
    }

    @Test
    fun driveLevelColors() {
        assertEquals(Color(0xFF4CAF7A), driveColor(DriveLevel.GOOD))
        assertEquals(Color(0xFFE0A800), driveColor(DriveLevel.WATCH))
        assertEquals(Color(0xFF64B5F6), driveColor(DriveLevel.CAUTION))
        assertEquals(Color(0xFFEF6C00), driveColor(DriveLevel.POOR))
        assertEquals(Color(0xFFD32F2F), driveColor(DriveLevel.STAY_HOME))
    }
}
