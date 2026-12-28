package app.northvane.weather.ui.home

import androidx.compose.ui.graphics.Color
import app.northvane.core.model.AlertCategory
import app.northvane.core.model.AlertSeverity
import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.OutageFactor
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.OutageRisk
import app.northvane.core.model.UnitSystem
import app.northvane.core.model.WeatherAlert
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.ClosureBand
import app.northvane.core.outlook.DriveLevel
import app.northvane.core.outlook.FloodFactor
import app.northvane.core.outlook.FloodRisk
import app.northvane.core.outlook.PrecipKind
import app.northvane.core.outlook.StormSummary
import app.northvane.core.util.UnitFormatter
import app.northvane.core.water.RiverGauge
import app.northvane.core.time.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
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

    // --- Flood risk chip: the phone's wiring (FloodRiskModel itself is golden-tested in core) ---

    private val floodZone = ZoneId.of("America/New_York")
    private val floodDay = LocalDate.parse("2026-01-16")

    private fun rainDay(mm: Double) =
        DailyForecast(floodDay, "Athens", 6.0, 2.0, WeatherCondition.RAIN, true, "Rain", 90, precipitationMm = mm)

    private fun floodWarning() = WeatherAlert(
        id = "a1", threadId = "a1", event = "Flood Warning", headline = null, description = null, instruction = null,
        severity = AlertSeverity.SEVERE, urgency = null, certainty = null, category = AlertCategory.WARNING,
        onset = Instant.parse("2026-01-16T12:00:00Z"), ends = Instant.parse("2026-01-17T02:00:00Z"),
    )

    @Test
    fun floodChipShowsAtThirtyNotTwentyNine() {
        // The rule itself, on hand-built risks: quiet weeks show nothing (floor 30 as of the
        // 2026-12-26 recalibration — the owner: chips popped "when nothing is actual happening").
        assertFalse(StormV2.floodVisible(FloodRisk(OutageLevel.LOW, 29, listOf(FloodFactor(FloodFactor.Kind.RAIN_TOTAL, 30.0)))))
        assertTrue(StormV2.floodVisible(FloodRisk(OutageLevel.ELEVATED, 30, listOf(FloodFactor(FloodFactor.Kind.RAIN_TOTAL, 30.0)))))
        // An alert product forces the chip even on a low score (the model floors at >= 25; this
        // pins the OR half of the rule for the day the floors ever move).
        assertTrue(StormV2.floodVisible(FloodRisk(OutageLevel.LOW, 5, listOf(FloodFactor(FloodFactor.Kind.ALERT, 25.0, "Flood Advisory")), "Flood Advisory")))
        // Through the real model: 43 mm ramps to 29 (hidden), 43.75 mm lands exactly on 30.
        assertNull(StormV2.floodFor(rainDay(43.0), emptyList(), emptyList(), emptyList(), floodZone, null))
        assertEquals(30, StormV2.floodFor(rainDay(43.75), emptyList(), emptyList(), emptyList(), floodZone, null)?.score)
    }

    @Test
    fun alertProductForcesTheFloodChipOnADryDay() {
        // No rain story at all...
        assertNull(StormV2.floodFor(rainDay(2.0), emptyList(), emptyList(), emptyList(), floodZone, null))
        // ...but a Flood Warning covering the app's 06:00→06:00 day drives the chip, quoted.
        val risk = StormV2.floodFor(rainDay(2.0), emptyList(), emptyList(), listOf(floodWarning()), floodZone, null)
        assertEquals("Flood Warning", risk?.alertEvent)
        assertEquals(OutageLevel.VERY_HIGH, risk?.level) // the 85 floor
    }

    @Test
    fun nearestGaugeWithinFifteenKmFeedsTheModel() {
        fun gauge(km: Double, changeFt: Double?) = RiverGauge("s$km", "GAUGE", km, heightChangeFt = changeFt)
        // 14 km: yes, converted from USGS feet to the metres the model reads.
        assertEquals(0.3048, StormV2.riverChange6hM(listOf(gauge(14.0, 1.0)))!!, 1e-9)
        // 16 km: no — beyond it, a gauge says little about the water here.
        assertNull(StormV2.riverChange6hM(listOf(gauge(16.0, 1.0))))
        assertEquals(0.1524, StormV2.riverChange6hM(listOf(gauge(14.0, 1.0), gauge(4.1, 0.5)))!!, 1e-9) // nearest wins
        assertNull(StormV2.riverChange6hM(emptyList()))                       // river data off
        assertNull(StormV2.riverChange6hM(listOf(gauge(5.0, null))))          // no change reading
        // The signal reaches the score: +15 for 0.3-0.6 m/6h over the rain-only 20.
        val risk = StormV2.floodFor(rainDay(31.25), emptyList(), emptyList(), emptyList(), floodZone, 0.4572)
        assertEquals(35, risk?.score)
        assertTrue(risk != null && StormV2.floodVisible(risk))
    }

    @Test
    fun floodDotRidesTheMorningRowsUnderTheSameRule() {
        // A 30 mm day with nothing else notable: quiet week, no row at all.
        assertTrue(StormV2.mornings(listOf(rainDay(30.0)), emptyList(), floodZone).isEmpty())
        // Same day with the warning out: the morning exists, carrying the flood risk.
        val mornings = StormV2.mornings(listOf(rainDay(30.0)), emptyList(), floodZone, alerts = listOf(floodWarning()))
        val morning = mornings[floodDay]
        assertNotNull(morning)
        assertEquals("Flood Warning", morning.flood?.alertEvent)
        assertNull(morning.school) // nothing else about it is notable
    }

    @Test
    fun floodWhyLinesCarryUnits() {
        val f = UnitFormatter(UnitSystem.METRIC)
        // mm like the outage chip's describe; m/6h for the river; the ALERT kind quotes the event.
        assertEquals("30.0 mm — a heavy rain total for the day", describeFlood(FloodFactor(FloodFactor.Kind.RAIN_TOTAL, 30.0), f))
        assertEquals("0.3 m in 6 h — the nearby river climbing fast", describeFlood(FloodFactor(FloodFactor.Kind.RIVER_RISING, 0.3048), f))
        assertEquals("Flash Flood Warning — a flood product is issued for the area", describeFlood(FloodFactor(FloodFactor.Kind.ALERT, 90.0, "Flash Flood Warning"), f))
        assertEquals("a flood product is issued for the area", describeFlood(FloodFactor(FloodFactor.Kind.ALERT, 90.0), f))
    }

    // --- Totals under a silent grid: the Barrington rule (owner feedback on 2.10.0, 2026-12-23) ---

    private val totalsDay = LocalDate.parse("2026-01-16")

    private fun summary(days: List<LocalDate>, rainMm: Double = 0.0, snowMm: Double = 0.0, iceMm: Double = 0.0) =
        StormSummary("Storm", PrecipKind.RAIN, null, null, days, rainMm, snowMm, iceMm, null, null)

    private fun totalsDaily(rainMm: Double? = null, snowMm: Double? = null, iceMm: Double? = null) =
        DailyForecast(totalsDay, "Barrington", 6.0, 2.0, WeatherCondition.RAIN, true, "Rain", 90,
            precipitationMm = rainMm, snowMm = snowMm, iceMm = iceMm)

    @Test
    fun silentHourlyTotalsTakeTheTextBackedDailyAmounts() {
        // The NWS grid read dry; the period text promised 1–2 in and core filled the daily entry
        // from it (GridData.enrichFromText). The cockpit must show that amount, not 0.
        val t = StormV2.totals(summary(listOf(totalsDay)), listOf(totalsDaily(rainMm = 50.8)))
        assertEquals(50.8, t.rainMm, 1e-9)
        assertEquals(0.0, t.snowMm, 1e-9)
        assertEquals(0.0, t.iceMm, 1e-9)
        // A day the forecast doesn't cover adds nothing.
        assertEquals(0.0, StormV2.totals(summary(listOf(totalsDay.plusDays(1))), listOf(totalsDaily(rainMm = 50.8))).rainMm, 1e-9)
    }

    @Test
    fun hourlyTotalsWinWhenTheGridSpeaksLouder() {
        // The grid's own event total is the estimate whenever it says anything: 30 mm hourly
        // over a thinner daily entry (12 mm)...
        val t = StormV2.totals(summary(listOf(totalsDay), rainMm = 30.0), listOf(totalsDaily(rainMm = 12.0)))
        assertEquals(30.0, t.rainMm, 1e-9)
        // ...and over a fatter one (2026-12-28 review: max() made the "best estimate" an upper
        // bound — whole 06:00–06:00 days, prose ranges at their top end).
        val fat = StormV2.totals(summary(listOf(totalsDay), rainMm = 30.0), listOf(totalsDaily(rainMm = 50.8)))
        assertEquals(30.0, fat.rainMm, 1e-9)
        // Snow the same: the silent scan takes the daily depth, the heavier scan keeps its number.
        val snow = StormV2.totals(summary(listOf(totalsDay), snowMm = 0.0), listOf(totalsDaily(rainMm = 19.05, snowMm = 76.2)))
        assertEquals(76.2, snow.snowMm, 1e-9)
        assertEquals(0.0, snow.rainMm, 1e-9) // a snow-bearing day's liquid is snow, not rain (fromDays' split)
        val heavy = StormV2.totals(summary(listOf(totalsDay), snowMm = 50.0), listOf(totalsDaily(snowMm = 20.0)))
        assertEquals(50.0, heavy.snowMm, 1e-9)
        // Ice fills from the daily entry too.
        val icy = StormV2.totals(summary(listOf(totalsDay)), listOf(totalsDaily(iceMm = 2.5)))
        assertEquals(2.5, icy.iceMm, 1e-9)
    }

    @Test
    fun hazardChipsGradeTheWorstRemainingDay() {
        // Portsmouth NH, 2026-12-24: a Flood Watch starting TODAY with a milder tomorrow inside
        // the same window. The chips graded the next morning alone, so the cockpit read
        // "Elevated" directly under today's "Very high" panel. Outage and flood now take the
        // worst REMAINING storm day; closures and drive keep answering the morning question.
        val today = LocalDate.parse("2026-01-15") // now = 05:00Z = 00:00 EST, so Jan 15 is today
        val hours = listOf(
            hour(2, rainMm = 13.0, gustKph = 80.0),  // today: the storm's real hours, in the 36 h scan
            hour(26, rainMm = 2.0, gustKph = 30.0),  // tomorrow: same event, weaker
        )
        val storm = summary(listOf(today, floodDay), rainMm = 76.0)
        val dayToday = DailyForecast(today, "Athens", 6.0, 2.0, WeatherCondition.RAIN, true, "Rain", 90,
            precipitationMm = 100.0,
            outageRisk = OutageRisk(OutageLevel.VERY_HIGH, 75, listOf(OutageFactor(OutageFactor.Kind.GUSTS, 80.0))))
        val dayTom = DailyForecast(floodDay, "Athens", 5.0, 1.0, WeatherCondition.RAIN, true, "Rain", 80,
            precipitationMm = 43.75,
            outageRisk = OutageRisk(OutageLevel.ELEVATED, 32, listOf(OutageFactor(OutageFactor.Kind.GUSTS, 45.0))))
        val view = StormV2.view(hours, listOf(dayToday, dayTom), storm, floodZone, now, showOutage = true)
        assertNotNull(view)
        assertEquals(OutageLevel.VERY_HIGH, view.outage?.level) // the old rule showed tomorrow's ELEVATED
        val expToday = StormV2.floodFor(dayToday, hours, emptyList(), emptyList(), floodZone, null)
        val expTom = StormV2.floodFor(dayTom, hours, emptyList(), emptyList(), floodZone, null)
        assertNotNull(expToday)
        assertNotNull(expTom)
        assertTrue(expToday.score > expTom.score) // fixture sanity: today really is the wetter day
        // The flood chip now equals the today panel — one storm can no longer wear two levels.
        assertEquals(expToday.level, view.flood?.level)
        assertEquals(expToday.score, view.flood?.score)
    }

    @Test
    fun viewCarriesTheDailyAwareTotals() {        // Barrington live case through view(): gusts trigger the cockpit while every hourly
        // precip value is zero; the daily entry, text-backed, drives the totals numerals.
        val hours = listOf(hour(2, gustKph = 80.0), hour(3, gustKph = 70.0), hour(4))
        val storm = StormSummary("Soaking rain", PrecipKind.RAIN, hours.first().time, hours.last().time.plusSeconds(3600),
            listOf(totalsDay), 0.0, 0.0, 0.0, null, null)
        val view = StormV2.view(hours, listOf(totalsDaily(rainMm = 50.8)), storm, floodZone, now, showOutage = false)
        assertNotNull(view)
        assertEquals(50.8, view.totals.rainMm, 1e-9)
        // The strip keeps the (silent) hourly shape — only the numerals change.
        assertEquals(2, view.strip.size) // the two gusting hours; the dry quiet hour isn't in the storm line
        assertEquals(0.0, view.strip.sumOf { it.precipitationMm ?: 0.0 }, 1e-9)
    }
    // --- 2026-12-28 review: river today only, per-feature switches, the evening-seeded drive ---

    private fun at(iso: String, snowCm: Double = 0.0, tempC: Double = -8.0) = HourlyForecast(
        time = Instant.parse(iso), temperatureC = tempC, condition = WeatherCondition.SNOW, isDaytime = false,
        shortForecast = null, precipitationChance = null, windSpeedKph = null, windDirection = null, humidityPercent = null,
        precipitationMm = snowCm / 10.0, snowMm = snowCm * 10.0,
    )

    /** 20 cm 6–11 PM EST on Jan 15, a dry −8 °C night, a dry Jan 16 commute. */
    private val eveningDump = listOf(
        at("2026-01-15T23:00:00Z", 4.0), at("2026-01-16T00:00:00Z", 4.0), at("2026-01-16T01:00:00Z", 4.0),
        at("2026-01-16T02:00:00Z", 4.0), at("2026-01-16T03:00:00Z", 4.0),
        at("2026-01-16T06:00:00Z"), at("2026-01-16T12:00:00Z"), at("2026-01-16T13:00:00Z"),
    )
    private val dumpDay = DailyForecast(floodDay, "Friday", -4.0, -10.0, WeatherCondition.SNOW, true, "Snow", 90, snowMm = 200.0)
    private val dumpStorm = StormSummary("Snowstorm", PrecipKind.SNOW, eveningDump.first().time, eveningDump[4].time.plusSeconds(3600),
        listOf(LocalDate.parse("2026-01-15"), floodDay), 0.0, 200.0, 0.0, null, null)

    @Test
    fun theDriveChipCarriesTheEveningsSnowIntoTheMorning() {
        val view = assertNotNull(StormV2.view(eveningDump, listOf(dumpDay), dumpStorm, floodZone, now, showOutage = false))
        assertEquals(ClosureBand.SHUT, view.school?.band)
        val morning = view.drive?.windows?.single { it.name == app.northvane.core.outlook.DriveWindow.Name.MORNING }
        assertNotNull(morning)
        assertTrue(morning.level > DriveLevel.GOOD, "closures SHUT beside 'Roads looking fine'")
        // The strip still shows only the day itself.
        assertTrue(view.drive!!.hours.all { it.time.atZone(floodZone).toLocalDate() == floodDay })
    }

    @Test
    fun eachRiskSwitchesOffOnItsOwn() {
        val all = assertNotNull(StormV2.view(eveningDump, listOf(dumpDay), dumpStorm, floodZone, now, showOutage = false))
        assertNotNull(all.school)
        assertNotNull(all.drive)
        val noClosures = assertNotNull(StormV2.view(eveningDump, listOf(dumpDay), dumpStorm, floodZone, now, showOutage = false,
            toggles = StormV2Toggles(closures = false)))
        assertNull(noClosures.school)
        assertNull(noClosures.stores)
        assertNotNull(noClosures.drive)
        val noDrive = assertNotNull(StormV2.view(eveningDump, listOf(dumpDay), dumpStorm, floodZone, now, showOutage = false,
            toggles = StormV2Toggles(drive = false)))
        assertNull(noDrive.drive)
        assertNotNull(noDrive.school)
        // Flood: the warning's morning row disappears with the switch.
        assertTrue(StormV2.mornings(listOf(rainDay(30.0)), emptyList(), floodZone, alerts = listOf(floodWarning()),
            toggles = StormV2Toggles(flood = false)).isEmpty())
        // Black ice feeds the closure rows only while black ice is on.
        val icy = DailyForecast(floodDay, "Friday", 1.0, -3.0, WeatherCondition.CLEAR, true, "Clear", 70,
            morningIce = app.northvane.core.model.MorningIce(blackIce = app.northvane.core.model.Likelihood.LIKELY))
        val commute = listOf(at("2026-01-16T12:00:00Z", tempC = -1.5))
        assertNotNull(StormV2.mornings(listOf(icy), commute, floodZone)[floodDay]?.school)
        assertNull(StormV2.mornings(listOf(icy), commute, floodZone, toggles = StormV2Toggles(morningIce = false))[floodDay]?.school)
    }

    @Test
    fun theRiversSixHourChangeSpeaksForTodayOnly() {
        // 31.25 mm (score 20) + a 0.46 m/6h rise (+15) = 35 on the gauge's own day...
        val withRiver = StormV2.mornings(listOf(rainDay(31.25)), emptyList(), floodZone, riverChange6hM = 0.4572, today = floodDay)
        assertEquals(35, withRiver[floodDay]?.flood?.score)
        // ...but the same reading must not raise a later forecast day (it used to raise all seven).
        val later = StormV2.mornings(listOf(rainDay(31.25)), emptyList(), floodZone, riverChange6hM = 0.4572, today = floodDay.minusDays(1))
        assertNull(later[floodDay])
    }

    @Test
    fun theTimelineCornerNamesEachPeakInItsOwnMeasure() {
        val metric = UnitFormatter(UnitSystem.METRIC)
        val imperial = UnitFormatter(UnitSystem.IMPERIAL)
        // Never "3.1 mm mm/h" or "0.40 in″/h", and snow depth is never folded into liquid.
        assertEquals("rain 3.1 mm/h", peakRateLabel(0.0, 3.1, 0.0, metric))
        assertEquals("rain 0.40 in/h", peakRateLabel(0.0, 10.16, 0.0, imperial))
        assertEquals("snow 2.5 cm/h · ice 1.0 mm/h", peakRateLabel(25.0, 0.0, 1.0, metric))
        assertNull(peakRateLabel(0.0, 0.0, 0.0, metric))
    }
}
