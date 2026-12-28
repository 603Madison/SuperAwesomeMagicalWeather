package app.northvane.core

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.Likelihood
import app.northvane.core.model.MorningIce
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.ClosureBand
import app.northvane.core.outlook.ClosureFactor
import app.northvane.core.outlook.Closures
import app.northvane.core.outlook.DriveAbility
import app.northvane.core.outlook.DriveLevel
import app.northvane.core.outlook.DriveReason
import app.northvane.core.outlook.DriveWindow
import app.northvane.core.outlook.StormV2Text
import app.northvane.core.time.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The closure model (and the drive day the same card shows beside it), scenario by scenario.
 * The golden numbers shared with the web port live in StormV2VectorsTest; this suite pins the
 * rules behind them, in local wall-clock terms (America/New_York, December: UTC−5).
 */
class ClosuresTest {

    private val zone = ZoneId.of("America/New_York")
    private val day = LocalDate.of(2026, 12, 9)

    /** One hour at local [date] [hour]:00; [snowCm] is depth, the model's snowMm is mm of depth. */
    private fun hour(date: LocalDate, hour: Int, tempC: Double, snowCm: Double = 0.0, iceMm: Double = 0.0, gustKph: Double? = null) =
        HourlyForecast(
            date.atTime(hour, 0).atZone(zone).toInstant(), tempC,
            if (snowCm > 0) WeatherCondition.SNOW else WeatherCondition.OVERCAST, hour in 7..16, null, 80,
            gustKph?.let { it * 0.6 }, null, null,
            windGustKph = gustKph,
            precipitationMm = snowCm / 10.0,
            snowMm = snowCm * 10.0,
            iceMm = iceMm,
        )

    private fun daily(pop: Int? = 90) = DailyForecast(day, "Wednesday", null, null, WeatherCondition.SNOW, true, "Snow", pop)

    private val evening = day.minusDays(1)

    /** 20 cm falling 6–11 PM the evening before, then a dry −8 °C night and commute. */
    private val eveningDump = (18..22).map { hour(evening, it, -8.0, snowCm = 4.0) } +
        listOf(hour(day, 1, -8.0), hour(day, 7, -8.0), hour(day, 8, -8.0))

    @Test
    fun eveningSnowThenADryCommuteShutsSchoolsAndCoversTheRoads() {
        val school = Closures.school(daily(), eveningDump, null, zone)
        assertEquals(ClosureBand.SHUT, school.band)
        assertEquals(listOf(ClosureFactor.Kind.SNOW_BY_COMMUTE), school.factors.map { it.kind })
        assertEquals(20.0, school.factors.single().value!!, 1e-9)

        // The drive day shows only the day's hours, but the ledger starts at 18:00 the evening
        // before: the morning commute drives on 20 cm, not on a midnight-fresh "clean" road.
        val drive = assertNotNull(DriveAbility.forDay(day, eveningDump, zone))
        assertTrue(drive.hours.all { it.time.atZone(zone).toLocalDate() == day })
        val morning = drive.windows.single { it.name == DriveWindow.Name.MORNING }
        assertTrue(morning.level > DriveLevel.GOOD, "an evening dump must not read 'Roads looking fine'")
        val covered = morning.reasons.single { it.kind == DriveReason.Kind.SNOW_COVERED }
        assertEquals(20.0, covered.value!!, 1e-9)
        assertNotEquals("Roads looking fine", StormV2Text.driveVerdict(morning.level))

        // The bug it replaces: a report over the day's hours alone starts the tally at midnight.
        val dayOnly = eveningDump.filter { it.time.atZone(zone).toLocalDate() == day }
        assertEquals(DriveLevel.GOOD, DriveAbility.report(day, dayOnly, zone).windows.single { it.name == DriveWindow.Name.MORNING }.level)
    }

    @Test
    fun driveDayIsNullWithoutHoursThatDay() {
        assertNull(DriveAbility.forDay(day, (18..22).map { hour(evening, it, -8.0, snowCm = 4.0) }, zone))
    }

    @Test
    fun aSeparateSnowLaterInTheWeekDoesNotMoveThisMorning() {
        // A light pack done by 11 PM: EARLY_END softens it below the show floor...
        val pack = listOf(hour(evening, 18, -3.0, snowCm = 6.0), hour(evening, 23, -3.0, snowCm = 0.5))
        val alone = Closures.school(daily(75), pack, null, zone)
        assertEquals(26, alone.score)
        assertTrue(alone.factors.any { it.kind == ClosureFactor.Kind.EARLY_END })
        // ...and 24 cm three days later, in the same hour list, changes nothing (it read 37).
        val later = (7..9).map { hour(day.plusDays(3), it, -6.0, snowCm = 8.0) }
        val withLater = Closures.school(daily(75), pack + later, null, zone)
        assertEquals(alone, withLater)
        assertEquals(
            Closures.stores(daily(75), pack, emptyList(), null, null, zone),
            Closures.stores(daily(75), pack + later, emptyList(), null, null, zone),
        )
    }

    @Test
    fun overnightPeakIsThisMorningsPeakNotTheWeeks() {
        // Heaviest hour of THIS morning at 5 AM; a heavier hour two days on used to steal it.
        val morning = listOf(hour(day, 5, -6.0, snowCm = 7.0), hour(day, 7, -6.0, snowCm = 2.0))
        val heavierLater = listOf(hour(day.plusDays(2), 14, -6.0, snowCm = 12.0))
        val a = Closures.school(daily(85), morning, null, zone)
        val b = Closures.school(daily(85), morning + heavierLater, null, zone)
        assertTrue(a.factors.any { it.kind == ClosureFactor.Kind.OVERNIGHT_PEAK })
        assertEquals(a, b)
    }

    @Test
    fun snowAfterTheCommuteDoesNotCancelAnEarlyEnd() {
        val pack = listOf(hour(evening, 19, -3.0, snowCm = 6.0))
        val afternoon = listOf(hour(day, 14, -3.0, snowCm = 3.0))
        assertEquals(Closures.school(daily(75), pack, null, zone), Closures.school(daily(75), pack + afternoon, null, zone))
    }

    @Test
    fun aDryBlackIceMorningHasNoStormToFinishEarly() {
        // Wet roads freezing under a clear sky: nothing fell this morning, so there is no
        // "storm finishing before dawn" to soften the call (it read 31 with EARLY_END).
        val dry = listOf(hour(evening, 17, 1.5), hour(day, 1, -1.5), hour(day, 7, -1.5))
        val school = Closures.school(daily(70), dry, MorningIce(blackIce = Likelihood.LIKELY), zone)
        assertEquals(listOf(ClosureFactor.Kind.BLACK_ICE), school.factors.map { it.kind })
        assertEquals(45, school.score)
        assertEquals(ClosureBand.LIKELY, school.band)
        // A quiet dry day carries no factors at all.
        assertEquals(emptyList(), Closures.school(daily(10), listOf(hour(day, 7, 4.0)), null, zone).factors)
        // Ice that stopped at 2 AM did fall this morning, and did finish early.
        val glaze = listOf(hour(evening, 19, -2.0, iceMm = 3.0), hour(day, 2, -2.0, iceMm = 4.0))
        assertTrue(Closures.school(daily(), glaze, null, zone).factors.any { it.kind == ClosureFactor.Kind.EARLY_END })
        // ...while freezing rain still falling at 7 AM is not over by dawn, whatever the snow did.
        val stillIcing = listOf(hour(evening, 20, -3.0, snowCm = 3.0), hour(day, 7, -2.0, iceMm = 1.0))
        assertFalse(Closures.school(daily(), stillIcing, null, zone).factors.any { it.kind == ClosureFactor.Kind.EARLY_END })
    }

    @Test
    fun windAloneNeverMovesTheSchoolCall() {
        val snow = listOf(hour(evening, 22, -5.0, snowCm = 6.0), hour(day, 2, -5.0, snowCm = 6.0))
        val windy = snow + hour(day, 7, -4.0, gustKph = 95.0)
        val calm = snow + hour(day, 7, -4.0)
        assertEquals(Closures.school(daily(), calm, null, zone).score, Closures.school(daily(), windy, null, zone).score)
    }

    @Test
    fun blackIceKeepsItsLikelihoodAllTheWayToTheWords() {
        val dry = listOf(hour(day, 7, -1.5))
        val likely = Closures.school(daily(), dry, MorningIce(blackIce = Likelihood.LIKELY), zone)
        val possible = Closures.school(daily(), dry, MorningIce(blackIce = Likelihood.POSSIBLE), zone)
        val likelyIce = likely.factors.single { it.kind == ClosureFactor.Kind.BLACK_ICE }
        val possibleIce = possible.factors.single { it.kind == ClosureFactor.Kind.BLACK_ICE }
        assertEquals(Likelihood.LIKELY, likelyIce.likelihood)
        assertEquals(Likelihood.POSSIBLE, possibleIce.likelihood)
        assertEquals("black ice likely on untreated roads", StormV2Text.closureFactor(likelyIce))
        assertEquals("black ice possible on untreated roads", StormV2Text.closureFactor(possibleIce))
        // Black ice alone is a delay story at most, never a closure.
        assertTrue(likely.band < ClosureBand.SHUT)
        assertTrue(possible.score < likely.score)
    }

    @Test
    fun theTemperatureLineSaysWhichWayItPushed() {
        val deepCold = listOf(hour(evening, 22, -20.0, snowCm = 8.0), hour(day, 7, -20.0))
        val thaw = listOf(hour(evening, 22, 0.5, snowCm = 8.0), hour(day, 7, 1.0))
        val cold = Closures.school(daily(), deepCold, null, zone)
        val warm = Closures.school(daily(), thaw, null, zone)
        val coldFactor = cold.factors.single { it.kind == ClosureFactor.Kind.COMMUTE_TEMP }
        val warmFactor = warm.factors.single { it.kind == ClosureFactor.Kind.COMMUTE_TEMP }
        assertTrue(cold.score > warm.score)
        assertFalse(StormV2Text.closureFactor(coldFactor).contains("soften"))
        assertTrue(StormV2Text.closureFactor(coldFactor).contains("cold"))
        assertTrue(StormV2Text.closureFactor(warmFactor).contains("soften"))
    }

    @Test
    fun glazeFloorsStoresAndLowConfidenceSoftensSchools() {
        val glaze = listOf(hour(evening, 19, -2.0, iceMm = 3.0), hour(day, 2, -2.0, iceMm = 4.0))
        assertEquals(60, Closures.stores(daily(), glaze, emptyList(), null, null, zone).score)
        val snow = listOf(hour(evening, 21, -4.0, snowCm = 6.0), hour(day, 7, -4.0, snowCm = 2.0))
        assertTrue(Closures.school(daily(40), snow, null, zone).score < Closures.school(daily(90), snow, null, zone).score)
    }

    @Test
    fun bandsAndTheShowFloor() {
        assertEquals(ClosureBand.NONE, Closures.bandFor(Closures.VISIBLE_SCORE - 1))
        assertEquals(ClosureBand.POSSIBLE, Closures.bandFor(Closures.VISIBLE_SCORE))
        assertEquals(ClosureBand.LIKELY, Closures.bandFor(45))
        assertEquals(ClosureBand.SHUT, Closures.bandFor(70))
        assertFalse(Closures.school(daily(), listOf(hour(day, 7, 4.0)), null, zone).visible)
    }

    private fun assertNotEquals(unexpected: String, actual: String) = kotlin.test.assertNotEquals(unexpected, actual)
}
