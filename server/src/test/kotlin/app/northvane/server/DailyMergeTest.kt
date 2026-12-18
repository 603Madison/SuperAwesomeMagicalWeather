package app.northvane.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

/** The night+day pairing of the mobile NwsParsers.parseDaily, merged into calendar days. */
class DailyMergeTest {
    private val forecast = """
    {
      "properties": { "periods": [
        {"name": "Overnight", "startTime": "2026-12-18T00:00:00-05:00", "isDaytime": false,
         "temperature": 20, "temperatureUnit": "F", "shortForecast": "Snow Likely",
         "icon": "https://api.weather.gov/icons/land/night/snow", "windSpeed": "10 mph", "windDirection": "NW"},
        {"name": "Friday", "startTime": "2026-12-18T06:00:00-05:00", "isDaytime": true,
         "temperature": 30, "temperatureUnit": "F", "shortForecast": "Snow",
         "icon": "https://api.weather.gov/icons/land/day/snow,70", "windSpeed": "15 to 20 mph", "windDirection": "N",
         "probabilityOfPrecipitation": {"value": 80.0, "unitCode": "wmoUnit:percent"}},
        {"name": "Friday Night", "startTime": "2026-12-18T18:00:00-05:00", "isDaytime": false,
         "temperature": 12, "temperatureUnit": "F", "shortForecast": "Snow",
         "icon": "https://api.weather.gov/icons/land/night/snow", "windSpeed": "20 km/h", "windDirection": "NE",
         "probabilityOfPrecipitation": {"value": 60.0, "unitCode": "wmoUnit:percent"}},
        {"name": "Saturday", "startTime": "2026-12-19T06:00:00-05:00", "isDaytime": true,
         "temperature": 25, "temperatureUnit": "F", "shortForecast": "Clear",
         "icon": "https://api.weather.gov/icons/land/day/skc"}
      ] }
    }
    """

    @Test
    fun overnightBelongsToThePreviousEvening() {
        val periods = NwsApi.parsePeriods(LenientJson.parseToJsonElement(forecast))
        assertEquals(4, periods.size)
        val days = NwsApi.mergeDays(periods, ZoneId.of("America/New_York"))
        // Dec 17 (the overnight's evening), Dec 18 (Friday + Friday Night), Dec 19 (Saturday).
        assertEquals(listOf("2026-12-17", "2026-12-18", "2026-12-19"), days.map { it.date.toString() })
        assertEquals("Overnight", days[0].night?.name)
        assertEquals("Friday", days[1].day?.name)
        assertEquals("Friday Night", days[1].night?.name)
        assertEquals("Saturday", days[2].day?.name)
        assertNull(days[2].night)
    }

    @Test
    fun periodsConvertWindAndTemperature() {
        val periods = NwsApi.parsePeriods(LenientJson.parseToJsonElement(forecast))
        val (overnight, friday, fridayNight) = periods
        assertEquals(-6.6667, overnight.temperatureC!!, 0.001) // integer °F → metric
        assertEquals(-1.1111, friday.temperatureC!!, 0.001)
        assertEquals(80, friday.precipitationChance)
        assertEquals(32.18688, friday.windKph!!, 0.001) // "15 to 20 mph" takes the maximum
        assertEquals(20.0, fridayNight.windKph!!, 0.001) // "20 km/h" stays
        assertEquals(180.0, NwsApi.windDirectionDegrees("South")!!, 0.001) // NWS writes full words
        assertEquals(Condition.SNOW, friday.condition)
        assertTrue(friday.icon!!.codes.first().pop == 70)
        assertTrue(friday.iconIsDay) // the day icon follows the URL, not just isDaytime
        assertEquals(Condition.SNOW, overnight.condition) // icon beats "Snow Likely" text
    }

    @Test
    fun alertsParseActualOnlyWithGeometry() {
        val alerts = """
        { "features": [
          {"id": "https://api.weather.gov/alerts/urn:weather:alert:a",
           "geometry": {"type": "Polygon", "coordinates": [[[0,0],[1,1],[0,1],[0,0]]]},
           "properties": {"id": "urn:weather:alert:a", "event": "Winter Storm Warning", "status": "Actual",
             "severity": "Severe", "headline": "h", "description": "d", "sent": "2026-12-18T16:00:00-05:00"}},
          {"properties": {"id": "urn:test", "event": "Test Warning", "status": "Test"}},
          {"properties": {"id": "urn:cancel", "event": "Flood Watch", "status": "Actual", "messageType": "Cancel"}},
          {"properties": {"id": "urn:advisory", "event": "Dense Fog Advisory", "status": "Actual", "severity": "Minor",
             "onset": "2026-12-18T17:00:00-05:00"}}
        ] }
        """
        val parsed = NwsApi.parseAlerts(LenientJson.parseToJsonElement(alerts))
        // Tests and cancellations drop; warnings sort ahead of advisories (mobile display order).
        assertEquals(listOf("Winter Storm Warning", "Dense Fog Advisory"), parsed.map { it.event })
        assertEquals("https://api.weather.gov/alerts/urn:weather:alert:a", parsed.first().id)
        assertTrue(parsed.first().geometry != null)
        assertNull(parsed.last().ends)
    }
}
