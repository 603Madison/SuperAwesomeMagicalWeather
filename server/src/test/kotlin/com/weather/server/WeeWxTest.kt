package com.weather.server

import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId

/**
 * The ported WeeWX parsers (core/.../weewx/WeeWxParsers.kt) and the current-route precedence,
 * offline: no live station anywhere — dead URLs use the closed localhost discard port 9.
 */
class WeeWxTest {
    private val zone = ZoneId.of("America/New_York")
    private val now = Instant.parse("2026-12-19T01:55:00Z")

    private fun config(url: String? = "http://127.0.0.1:9/northvane.json", maxAgeMin: Int = 30) =
        ServerConfig(
            dataDir = File("."), port = 0, weewxUrl = url, weewxMaxAgeMin = maxAgeMin, upstreamTimeoutMs = 2_000,
            // The station sits ~1 km from the test place (33.9585,-83.3775).
            weewxLat = 33.95, weewxLon = -83.37,
        )

    // --- format auto-detection, exactly like the mobile detect() ---

    @Test
    fun formatsAutoDetectLikeMobile() {
        assertEquals(WeeWxFormat.NORTHVANE_JSON, WeeWxParsers.detect("  {\"northvane_format\":1}"))
        assertEquals(WeeWxFormat.CLIENTRAW, WeeWxParsers.detect("12345 10 15 290"))
        assertEquals(WeeWxFormat.CUMULUS_REALTIME, WeeWxParsers.detect("18/12/26 20:55 45.0"))
    }

    // --- skin JSON (weewx/skins/Northvane, always metric) ---

    @Test
    fun skinJsonMapsToMetricFields() {
        val body = """
            {"northvane_format":1,"station":"Backyard Davis","time":1766091300,
             "outTemp_C":7.25,"outHumidity":62.0,"dewpoint_C":0.4,
             "windSpeed_kph":19.3,"windGust_kph":33.0,"windDir":290,
             "barometer_hPa":1021.3,"rainRate_mmph":0.6,"dayRain_mm":1.2,
             "heatindex_C":null,"windchill_C":6.1,"UV":0.4,"radiation":35}
        """.trimIndent()
        val read = WeeWxParsers.parse(body, WeeWxFormat.AUTO, "My WeeWX station", zone, lastModified = null, now = now)
        assertEquals(Instant.ofEpochSecond(1766091300), read.observedAt)
        assertEquals("Backyard Davis", read.stationName)
        assertEquals(7.25, read.temperatureC!!, 0.001)
        assertEquals(6.1, read.feelsLikeC!!, 0.001) // wind chill beats the temperature by >0.5 °C
        assertEquals(0.4, read.dewpointC!!, 0.001)
        assertEquals(62.0, read.humidityPercent!!, 0.001)
        assertEquals(19.3, read.windSpeedKph!!, 0.001)
        assertEquals(33.0, read.windGustKph!!, 0.001)
        assertEquals(290.0, read.windDirectionDeg!!, 0.001)
        assertEquals(1021.3, read.pressureHpa!!, 0.001)
        assertEquals(1.2, read.rainTodayMm!!, 0.001)
        assertEquals(0.6, read.rainRateMmPerHour!!, 0.001)
        assertEquals(0.4, read.uvIndex!!, 0.001)
        assertEquals(35.0, read.solarRadiationWm2!!, 0.001)
    }

    @Test
    fun skinJsonDerivesWhatTheStationSkips() {
        val body = """{"northvane_format":1,"station":"", "time":1766091300,"outTemp_C":25.0,"outHumidity":80.0}"""
        val read = WeeWxParsers.parse(body, WeeWxFormat.AUTO, "My WeeWX station", zone, lastModified = null, now = now)
        assertEquals("My WeeWX station", read.stationName) // blank station field → configured label
        assertEquals(Units.dewpointC(25.0, 80.0)!!, read.dewpointC!!, 0.001) // derived, mobile parity
        assertEquals(Units.feelsLikeC(25.0, 80.0, null)!!, read.feelsLikeC!!, 0.001)
    }

    @Test
    fun skinJsonWithoutMarkerOrReadingsIsRejected() {
        // Not our template: mobile raises ParseException with exactly this rule.
        runCatching { WeeWxParsers.parse("""{"temp":3.0}""", WeeWxFormat.AUTO, "S", zone, null, now) }
            .onFailure { assertTrue(it is WeeWxException) }
        // Ours, but empty: the no-readings guard.
        runCatching { WeeWxParsers.parse("""{"northvane_format":1}""", WeeWxFormat.AUTO, "S", zone, null, now) }
            .onFailure { assertTrue((it as WeeWxException).message!!.contains("no readings")) }
    }

    // --- clientraw.txt: fixed units (knots, °C, hPa, mm, mm/min), Last-Modified as the clock ---

    @Test
    fun clientrawDecodesMobileUnitsAndUsesLastModifiedTime() {
        val f = Array(80) { "0" }
        f[0] = "12345"; f[1] = "10"; f[2] = "15"; f[3] = "290"; f[4] = "7.2"; f[5] = "62"
        f[6] = "1021.3"; f[7] = "1.2"; f[10] = "0.05"; f[32] = "HOME_STATION-01"; f[72] = "0.4"
        val lastModified = now.minusSeconds(4 * 60)
        val read = WeeWxParsers.parse(f.joinToString(" "), WeeWxFormat.AUTO, "My WeeWX station", zone, lastModified, now)
        // The line's own stamp carries no zone or year: mobile reads the time off Last-Modified.
        assertEquals(lastModified, read.observedAt)
        assertEquals("HOME STATION", read.stationName) // dash-suffix cut, underscores to spaces
        assertEquals(18.52, read.windSpeedKph!!, 0.01) // knots → km/h
        assertEquals(27.78, read.windGustKph!!, 0.01)
        assertEquals(290.0, read.windDirectionDeg!!, 0.001)
        assertEquals(7.2, read.temperatureC!!, 0.001)
        assertEquals(62.0, read.humidityPercent!!, 0.001)
        assertEquals(1021.3, read.pressureHpa!!, 0.001)
        assertEquals(1.2, read.rainTodayMm!!, 0.001)
        assertEquals(3.0, read.rainRateMmPerHour!!, 0.001) // mm/min → mm/h
        assertEquals(0.4, read.dewpointC!!, 0.001)
        // A file that isn't clientraw (wrong magic) still parses as clientraw once detected…
        runCatching { WeeWxParsers.parseClientRaw("54321 10", "S", now) }
            .onFailure { assertTrue(it is WeeWxException) } // …but a short/wrong-header body throws
        // …with no Last-Modified the fetch clock (now) stands in (mobile's `lastModified ?: now`).
        assertEquals(now, WeeWxParsers.parse(f.joinToString(" "), WeeWxFormat.CLIENTRAW, "S", zone, null, now).observedAt)
    }

    // --- Cumulus realtime.txt: units declared inline, station-local wall time ---

    @Test
    fun realtimeDecodesDeclaredUnitsAndPlaceLocalTime() {
        val f = Array(55) { "0" }
        f[0] = "18/12/26"; f[1] = "20:55"; f[2] = "45.0"; f[3] = "62"; f[4] = "33.0"; f[5] = "12"
        f[6] = "8"; f[7] = "290"; f[8] = "0.02"; f[9] = "0.1"; f[10] = "30.10"
        f[13] = "mph"; f[14] = "°F"; f[15] = "inHg"; f[16] = "in"
        f[40] = "20"; f[43] = "2.1"; f[45] = "180"; f[54] = "48.0"
        val read = WeeWxParsers.parse(f.joinToString(" "), WeeWxFormat.AUTO, "Cumulus Cottage", zone, null, now)
        // 20:55 on 18 Dec 2026 at the place (EST, UTC-5) — mobile's atZone(zone) reading.
        assertEquals(Instant.parse("2026-12-19T01:55:00Z"), read.observedAt)
        assertEquals("Cumulus Cottage", read.stationName)
        assertEquals(7.222, read.temperatureC!!, 0.001) // °F → °C
        assertEquals(0.556, read.dewpointC!!, 0.001)
        assertEquals(19.312, read.windSpeedKph!!, 0.001) // mph → km/h
        assertEquals(32.187, read.windGustKph!!, 0.001) // field 40 wins over the 6 fallback
        assertEquals(1019.30, read.pressureHpa!!, 0.01) // inHg → hPa
        assertEquals(0.508, read.rainRateMmPerHour!!, 0.001) // in → mm
        assertEquals(2.54, read.rainTodayMm!!, 0.001)
        assertEquals(8.889, read.feelsLikeC!!, 0.001) // reported field 54, not derived
        assertEquals(2.1, read.uvIndex!!, 0.001)
        assertEquals(180.0, read.solarRadiationWm2!!, 0.001)
        // Too few fields is a hard parse refusal, like mobile's guard.
        runCatching { WeeWxParsers.parseRealtime("18/12/26 20:55 45.0", "S", zone) }
            .onFailure { assertTrue(it.message!!.contains("too few fields")) }
    }

    // --- freshness gate (SAMW_WEEWX_MAX_AGE_MIN) ---

    @Test
    fun staleReadingsMakeTheStationInvisible() {
        val fresh = WeeWxReading(observedAt = now.minusSeconds(25 * 60), stationName = "S", temperatureC = 7.0)
        assertEquals(fresh.observedAt, WeeWx.withAgeChecked(fresh, null, config(maxAgeMin = 30), now).observedAt)
        // Older than the limit: mobile throws StaleDataException; here it's a WeeWxException the
        // route swallows, so the home station can never serve yesterday's weather.
        val stale = fresh.copy(observedAt = now.minusSeconds(45 * 60))
        runCatching { WeeWx.withAgeChecked(stale, null, config(maxAgeMin = 30), now) }
            .onFailure { assertTrue((it as WeeWxException).message!!.contains("45 minutes")) }
        // No time in the body at all: Last-Modified stands in, and is stamped onto the reading.
        val lastMod = now.minusSeconds(60)
        val stamped = WeeWx.withAgeChecked(fresh.copy(observedAt = null), lastMod, config(), now)
        assertEquals(lastMod, stamped.observedAt)
        // Even the header too: the fetch clock (so a static file nobody touched is never "fresh").
        val clocked = WeeWx.withAgeChecked(fresh.copy(observedAt = null), null, config(maxAgeMin = 1), now)
        assertEquals(now, clocked.observedAt)
    }

    // --- route precedence: weewx (fresh) → observation → OWM → hourly_estimate ---

    @Test
    fun deadWeeWxStationFallsBackToNwsSilently() = testApplication {
        // Port 9 is the discard port: nothing listens there, so the fetch always fails.
        val services = Services(config())
        val body = currentSeed(source = "observation", temperatureC = 9.9, condition = "mostly_cloudy")
        services.cache.put("current:33.9585,-83.3775", body, CacheTtl.CURRENT_MS)
        application { module(services) }
        try {
            val response = client.get("/api/current?lat=33.9585&lon=-83.3775")
            assertEquals(HttpStatusCode.OK, response.status)
            val served = LenientJson.parseToJsonElement(response.bodyAsText()).asObj()!!
            assertEquals("observation", served.str("source"))
            assertEquals(9.9, served.dbl("temperatureC")!!, 0.001)
        } finally {
            services.close()
        }
    }

    @Test
    fun freshWeeWxReadingWinsAndCarriesItsBadgeFields() = testApplication {
        val services = Services(config())
        val key = "33.9585,-83.3775"
        val reading = WeeWxReading(
            observedAt = Instant.parse("2026-12-19T00:50:00Z"),
            stationName = "Backyard Davis",
            temperatureC = 7.2,
            feelsLikeC = 4.1,
            dewpointC = 0.4,
            humidityPercent = 62.0,
            windSpeedKph = 19.3,
            windGustKph = 33.0,
            windDirectionDeg = 290.0,
            pressureHpa = 1021.3,
            rainTodayMm = 1.2,
        )
        services.cache.put(com.weather.server.routes.WEEWX_CACHE_KEY, reading, CacheTtl.WEEWX_MS)
        services.cache.put("current:$key", currentSeed(source = "observation", temperatureC = 9.9, condition = "mostly_cloudy"), CacheTtl.CURRENT_MS)
        application { module(services) }
        try {
            val served = LenientJson.parseToJsonElement(client.get("/api/current?lat=33.9585&lon=-83.3775").bodyAsText()).asObj()!!
            assertEquals("weewx", served.str("source"))
            assertEquals("Backyard Davis", served.str("stationName"))
            assertEquals(7.2, served.dbl("temperatureC")!!, 0.001) // station beats the airport
            assertEquals(4.1, served.dbl("feelsLikeC")!!, 0.001)
            assertEquals(0.62, served.dbl("humidity")!!, 0.001)
            assertEquals(1021.3, served.dbl("pressureHpa")!!, 0.001)
            assertEquals(1.2, served.dbl("precipitationMm")!!, 0.001)
            // The skin carries no sky condition: NWS supplies text/icon/condition (mobile merge).
            assertEquals("mostly_cloudy", served.str("condition"))
            assertEquals("Mostly Cloudy", served.str("text"))
            assertEquals(16.1, served.dbl("visibilityKm")!!, 0.001) // not measured at home → NWS
            assertEquals("2026-12-19T00:50:00Z", served.str("observedAt"))
            // Mobile's withDaylight: 00:50Z in Georgia is deep night by the sun, not the icon.
            assertEquals(true, served.obj("icon")?.bool("isDay")) // the NWS icon still says day…
            assertEquals(true, served.bool("isNight")) // …but WeeWX nights follow the solar clock
        } finally {
            services.close()
        }
    }

    private fun currentSeed(source: String, temperatureC: Double, condition: String) = CurrentBodySeed.body(source, temperatureC, condition)

    @Test
    fun configEnvParsingMatchesTheContractTable() {
        val blank = ServerConfig.fromEnvironment(mapOf("SAMW_DATA_DIR" to "/tmp/x", "SAMW_WEEWX_MAX_AGE_MIN" to "abc"))
        assertEquals("none", blank.weewxAuth)
        assertEquals(30, blank.weewxMaxAgeMin)
        assertEquals("My WeeWX station", blank.weewxName)
        assertNull(blank.weewxUrl)
        val full = ServerConfig.fromEnvironment(
            mapOf(
                "SAMW_WEEWX_URL" to "http://192.168.1.20/weewx/northvane.json",
                "SAMW_WEEWX_AUTH" to "BEARER",
                "SAMW_WEEWX_SECRET" to "tok",
                "SAMW_WEEWX_NAME" to "Cave Station",
                "SAMW_WEEWX_MAX_AGE_MIN" to "5",
            ),
        )
        assertEquals("bearer", full.weewxAuth) // normalized, unknown modes fall back to none
        assertEquals("tok", full.weewxSecret)
        assertEquals("Cave Station", full.weewxName)
        assertEquals(5, full.weewxMaxAgeMin)
        assertEquals("none", ServerConfig.fromEnvironment(mapOf("SAMW_WEEWX_AUTH" to "digest")).weewxAuth)
    }
}

/** A contract-shaped /api/current body to stand in for the NWS chain in offline route tests. */
private object CurrentBodySeed {
    fun body(source: String, temperatureC: Double, condition: String) = com.weather.server.routes.CurrentBody(
        source = source,
        timeZone = "America/New_York",
        observedAt = "2026-12-18T20:53:00-05:00",
        stationName = "Athens Ben Epps Airport",
        text = "Mostly Cloudy",
        icon = IconOut(isDay = true, codes = listOf(IconCodeOut("bkn", null))),
        condition = condition,
        temperatureC = temperatureC,
        feelsLikeC = 6.0,
        humidity = 0.7,
        dewpointC = 2.0,
        windSpeedKph = 12.0,
        windGustKph = 20.0,
        windDirection = 180,
        pressureHpa = 1020.0,
        visibilityKm = 16.1,
        precipitationMm = 0.4,
        isNight = false,
    )
}

