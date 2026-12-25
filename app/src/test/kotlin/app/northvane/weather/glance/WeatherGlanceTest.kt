package app.northvane.weather.glance

import app.northvane.core.model.AlertCategory
import app.northvane.core.model.AlertSeverity
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.UnitSystem
import app.northvane.core.model.WeatherAlert
import app.northvane.core.model.WeatherCondition
import app.northvane.core.model.WeatherSnapshot
import app.northvane.core.util.UnitFormatter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import app.northvane.core.time.*

class WeatherGlanceTest {
    private val zone = ZoneId.of("America/New_York")
    // Friday Nov 6, 2026, 10:00 AM local.
    private val now = Instant.parse("2026-11-06T15:00:00Z")
    private val hourFormat = DateTimeFormatter.ofPattern("h a").withZone(zone)
    private val clockFormat = DateTimeFormatter.ofPattern("h:mm a").withZone(zone)

    private val rainAt3 = (0 until 30).map { i ->
        HourlyForecast(
            time = now.plus(Duration.ofHours(i.toLong())), temperatureC = 12.0, condition = WeatherCondition.CLEAR, isDaytime = true,
            shortForecast = null, precipitationChance = if (i in 5..8) 80 else 5, windSpeedKph = 10.0, windDirection = "W",
            humidityPercent = 60.0, precipitationMm = if (i in 5..8) 2.0 else 0.0,
        )
    }

    private fun snapshot(hourly: List<HourlyForecast> = rainAt3, age: Duration = Duration.ofMinutes(10), alerts: List<WeatherAlert> = emptyList()) =
        WeatherSnapshot(locationId = "p", fetchedAt = now.minus(age), timeZoneId = zone.id, placeName = "Portland", hourly = hourly, alerts = alerts)

    private fun alert(category: AlertCategory, ends: Instant?) = WeatherAlert(
        id = "a", threadId = "a", event = "Winter Storm Warning", headline = null, description = null, instruction = null,
        severity = AlertSeverity.SEVERE, urgency = null, certainty = null, category = category, ends = ends,
    )

    private fun glance(snapshot: WeatherSnapshot) =
        WeatherGlance.from(snapshot, now, zone, UnitFormatter(UnitSystem.IMPERIAL), clockFormat::format, hourFormat::format)

    @Test
    fun temperatureAndTheNextThing() {
        val glance = glance(snapshot())!!
        assertTrue(glance.text, glance.text.startsWith("54°. Rain"))
        assertTrue(glance.text, "3 PM" in glance.text)
        assertFalse(glance.text, glance.text.endsWith("."))
        // It can show on a locked phone, so it never says where.
        assertFalse(glance.text, "Portland" in glance.text)
        assertEquals(now.plus(Duration.ofMinutes(110)), glance.validUntil)
    }

    @Test
    fun oldOrEmptyForecastSaysNothing() {
        assertNull(glance(snapshot(age = Duration.ofHours(2))))
        assertNull(glance(snapshot(hourly = emptyList())))
    }

    @Test
    fun warningComesFirstUntilItEnds() {
        val soon = now.plus(Duration.ofMinutes(20))
        val glance = glance(snapshot(alerts = listOf(alert(AlertCategory.WARNING, soon))))!!
        assertEquals("54°. Winter Storm Warning", glance.text)
        assertEquals(soon, glance.validUntil)

        val over = glance(snapshot(alerts = listOf(alert(AlertCategory.WARNING, now.minus(Duration.ofMinutes(1))))))!!
        assertTrue(over.text, over.text.startsWith("54°. Rain"))
        val watch = glance(snapshot(alerts = listOf(alert(AlertCategory.WATCH, soon))))!!
        assertTrue(watch.text, watch.text.startsWith("54°. Rain"))
    }

    @Test
    fun refreshesOnlyOldForecasts() {
        assertTrue(GlanceRefreshWorker.isStale(null, now))
        assertTrue(GlanceRefreshWorker.isStale(now.minus(Duration.ofMinutes(46)), now))
        assertFalse(GlanceRefreshWorker.isStale(now.minus(Duration.ofMinutes(44)), now))
    }
}
