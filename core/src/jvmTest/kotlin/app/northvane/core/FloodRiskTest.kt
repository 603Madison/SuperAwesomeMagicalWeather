package app.northvane.core

import app.northvane.core.model.AlertCategory
import app.northvane.core.model.AlertSeverity
import app.northvane.core.model.DailyForecast
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.WeatherAlert
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.FloodRiskModel
import app.northvane.core.outlook.StormV2Text
import app.northvane.core.time.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FloodRiskTest {
    private val zone = ZoneId.of("America/New_York")
    private val date = LocalDate.of(2026, 12, 9)

    private fun alert(event: String) = WeatherAlert(
        id = event, threadId = event, event = event, headline = null, description = null, instruction = null,
        severity = AlertSeverity.MODERATE, urgency = null, certainty = null, category = AlertCategory.OTHER,
        onset = Instant.parse("2026-12-09T15:00:00Z"), expires = Instant.parse("2026-12-10T03:00:00Z"),
    )

    private fun risk(vararg events: String) = FloodRiskModel.estimate(
        DailyForecast(date, "Wednesday", null, null, WeatherCondition.RAIN, true, "Rain", 80, precipitationMm = 3.0),
        emptyList(), emptyList(), events.map(::alert), zone,
    )

    @Test
    fun everyProductHitsItsOwnRow() {
        // The old first-match `contains` put "Flood Warning"/"Flood Watch" ahead of the coastal
        // rows: a Coastal Flood Warning floored at 85 and a coastal Watch/Advisory at 40.
        assertEquals(70, risk("Coastal Flood Warning").score)
        assertEquals(35, risk("Coastal Flood Watch").score)
        assertEquals(35, risk("Coastal Flood Advisory").score)
        assertEquals(70, risk("Lakeshore Flood Warning").score)
        assertEquals(85, risk("Flood Warning").score)
        assertEquals(90, risk("Flash Flood Warning").score)
        assertEquals(40, risk("Flash Flood Watch").score)
        assertEquals(40, risk("Flood Watch").score)
        assertEquals(40, risk("Flood Advisory").score)
        assertEquals(25, risk("Hydrologic Outlook").score)
        assertEquals(95, risk("Tsunami Warning").score)
        // Legacy variants stay on their family's floor; statements and non-products don't count.
        assertEquals(85.0, FloodRiskModel.floorFor("Areal Flood Warning"))
        assertNull(FloodRiskModel.floorFor("Coastal Flood Statement"))
        assertNull(FloodRiskModel.floorFor("Coastal Flood Message"))
        assertNull(FloodRiskModel.floorFor("Winter Storm Warning"))
        // The strongest product of the day wins, whatever the order alerts arrive in.
        assertEquals("Flood Warning", risk("Coastal Flood Warning", "Flood Warning").alertEvent)
        assertEquals("Flood Warning", risk("Flood Warning", "Coastal Flood Warning").alertEvent)
    }

    @Test
    fun aHydrologicOutlookReadsAsARealWordNotABlank() {
        val outlook = risk("Hydrologic Outlook")
        assertEquals(OutageLevel.LOW, outlook.level)
        assertEquals("Hydrologic Outlook", outlook.alertEvent) // so the chip rule shows it
        for (level in OutageLevel.entries) assertTrue(StormV2Text.floodLevel(level).isNotBlank(), "$level has no words")
        assertEquals("Flooding unlikely", StormV2Text.floodLevel(OutageLevel.LOW))
    }
}
