package app.northvane.mini

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.UnitSystem
import app.northvane.core.model.WeatherCondition
import app.northvane.core.model.WeatherSnapshot
import app.northvane.core.outlook.FloodRisk
import app.northvane.core.util.UnitFormatter
import app.northvane.mini.ui.DayRisks
import app.northvane.mini.ui.dayRisks
import app.northvane.mini.ui.riskLines
import app.northvane.core.time.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class MiniRisksTest {
    private val day = DailyForecast(LocalDate.of(2026, 12, 9), "Wednesday", 4.0, -2.0, WeatherCondition.CLEAR, true, "Sunny", 10)

    @Test
    fun aZoneThePhoneDoesNotKnowDoesNotCrash() {
        val snapshot = WeatherSnapshot(locationId = "p", fetchedAt = Instant.parse("2026-12-09T12:00:00Z"),
            timeZoneId = "Not/AZone", daily = listOf(day))
        assertFalse(dayRisks(snapshot, day).any)
    }

    @Test
    fun aLowFloodLineHasWords() {
        val lines = riskLines(DayRisks(flood = FloodRisk(OutageLevel.LOW, 25, emptyList(), "Hydrologic Outlook")), UnitFormatter(UnitSystem.IMPERIAL))
        assertEquals(listOf("Flood risk: Flooding unlikely"), lines)
    }
}
