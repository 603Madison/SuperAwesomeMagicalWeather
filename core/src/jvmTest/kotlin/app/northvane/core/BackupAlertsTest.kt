package app.northvane.core

import app.northvane.core.alerts.AlertTracker
import app.northvane.core.alerts.BackupAlerts
import app.northvane.core.alerts.NotifiedAlerts
import app.northvane.core.model.AlertCategory
import app.northvane.core.model.GeoPoint
import app.northvane.core.model.SavedLocation
import app.northvane.core.model.Section
import app.northvane.core.model.WeatherSnapshot
import app.northvane.core.net.HttpClients
import app.northvane.core.nws.NwsClient
import app.northvane.core.nws.NwsParsers
import app.northvane.core.owm.OwmClient
import app.northvane.core.repo.CachedNwsPoint
import app.northvane.core.repo.FetchPlan
import app.northvane.core.repo.NwsPointCache
import app.northvane.core.repo.SourceConfig
import app.northvane.core.repo.WeatherRepository
import app.northvane.core.time.*
import app.northvane.core.weewx.WeeWxClient
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Alerts when weather.gov is down: the backup, and never "no alerts" for a failed check. */
class BackupAlertsTest {
    private val now = Instant.parse("2026-12-28T16:45:00Z")

    /** What the Iowa Environmental Mesonet answered for Barrington, NH during the Dec 28 storm. */
    private val iem = """{"events": [
      {"url": "/vtec/?year=2026&wfo=KGYX&phenomena=FA&significance=A&eventid=0007", "issue": "2026-12-28T12:00:00Z", "expire": "2026-12-29T18:00:00Z", "eventid": 7, "phenomena": "FA", "significance": "A", "wfo": "GYX", "name": "Flood Watch", "ugc": "NHZ010"},
      {"url": "/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=W&eventid=0003", "issue": "2026-12-28T18:00:00Z", "expire": "2026-12-29T06:00:00Z", "eventid": 3, "phenomena": "HW", "significance": "W", "wfo": "GYX", "name": "High Wind Warning", "ugc": "NHZ010"},
      {"url": "/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=W&eventid=0003", "issue": "2026-12-28T18:00:00Z", "expire": "2026-12-29T06:00:00Z", "eventid": 3, "phenomena": "HW", "significance": "W", "wfo": "GYX", "name": "High Wind Warning", "ugc": "NHZ012"},
      {"url": "/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=A&eventid=0002", "issue": "2026-12-28T18:00:00Z", "expire": "2026-12-27T18:23:00Z", "eventid": 2, "phenomena": "HW", "significance": "A", "wfo": "GYX", "name": "High Wind Watch", "ugc": "NHZ010"}
    ], "generated_at": "2026-12-28T16:43:21Z"}"""

    @Test
    fun backupKeepsWhatsInEffectOncePerEvent() {
        val alerts = BackupAlerts.parse(iem, now)
        // The watch was replaced by the warning (its expiry moved into the past); the warning is listed once though it covers two zones.
        assertEquals(listOf("Flood Watch", "High Wind Warning"), alerts.map { it.event })
        val warning = alerts[1]
        assertEquals(AlertCategory.WARNING, warning.category)
        assertEquals("KGYX.HW.W.0003", warning.vtec)
        assertEquals(Instant.parse("2026-12-29T06:00:00Z"), warning.ends)
        assertTrue(warning.viaBackup)
        assertTrue(warning.description!!.contains("https://mesonet.agron.iastate.edu/vtec/?year=2026&wfo=KGYX"))
        assertEquals(AlertCategory.WATCH, alerts[0].category)
    }

    @Test
    fun backupRefusesLinksThatArentItsOwn() {
        val json = iem.replace("/vtec/?year=2026&wfo=KGYX&phenomena=FA", "https://evil.example/?wfo=KXXX&phenomena=FA")
        val flood = BackupAlerts.parse(json, now).first()
        assertFalse(flood.description!!.contains("evil.example"))
        assertEquals("KGYX.FA.A.0007", flood.vtec) // the office comes from the "wfo" field instead
    }

    @Test
    fun weatherGovAlertsCarryTheirVtecEvent() {
        assertEquals("KGYX.HW.W.0003", NwsParsers.vtecKey("/O.NEW.KGYX.HW.W.0003.261228T1800Z-261229T0600Z/"))
        assertEquals(null, NwsParsers.vtecKey("not vtec"))
    }

    @Test
    fun oneEventIsNotifiedOnceAcrossSources() {
        val tracker = AlertTracker()
        val backup = BackupAlerts.parse(iem, now).first { it.event == "High Wind Warning" }
        val (first, state1) = tracker.select("home", listOf(backup), AlertCategory.entries.toSet(), NotifiedAlerts(), now)
        assertEquals(1, first.size)
        // weather.gov comes back with the same event under its own id: not notified again.
        val nws = backup.copy(id = "urn:oid:2.49.0.1.840.0.abc", threadId = "urn:oid:2.49.0.1.840.0.abc", viaBackup = false, description = "Full text")
        val (second, state2) = tracker.select("home", listOf(nws), AlertCategory.entries.toSet(), state1, now)
        assertTrue(second.isEmpty())
        // A later update of it from weather.gov still comes through, as an update.
        val update = nws.copy(id = "urn:oid:2.49.0.1.840.0.def", threadId = nws.threadId, messageType = "Update")
        val (third, state3) = tracker.select("home", listOf(update), AlertCategory.entries.toSet(), state2, now)
        assertEquals(1, third.size)
        assertTrue(third.single().isUpdateOfNotified)
        // And the backup listing it again (weather.gov down once more) stays quiet.
        val (fourth, _) = tracker.select("home", listOf(backup), AlertCategory.entries.toSet(), state3, now)
        assertTrue(fourth.isEmpty())
    }

    @Test
    fun aFailedCheckKeepsTheKnownAlerts() {
        val known = BackupAlerts.parse(iem, now)
        val before = WeatherSnapshot("home", now.minusSeconds(1800), "America/New_York", alerts = known, sectionTimes = mapOf(Section.ALERTS to now.minusSeconds(1800)))
        val failed = WeatherSnapshot("home", now, "America/New_York", alertsCheckFailed = true)
        val kept = failed.keepingAlertsFrom(before, now)
        assertEquals(known, kept.alerts)
        assertTrue(kept.alertsCheckFailed)
        assertEquals(now.minusSeconds(1800), kept.sectionTimes[Section.ALERTS])
        // Ended alerts aren't carried, nor anything into a successful check, nor another place's alerts.
        assertTrue(failed.keepingAlertsFrom(before, Instant.parse("2026-12-30T00:00:00Z")).alerts.isEmpty())
        assertTrue(failed.copy(alertsCheckFailed = false).keepingAlertsFrom(before, now).alerts.isEmpty())
        assertTrue(failed.keepingAlertsFrom(before.copy(locationId = "other"), now).alerts.isEmpty())
    }

    private class MemoryCache : NwsPointCache {
        val map = mutableMapOf<String, CachedNwsPoint>()
        override suspend fun get(key: String) = map[key]
        override suspend fun put(key: String, value: CachedNwsPoint) { map[key] = value }
    }

    private fun repo(fake: FakeNetwork, cache: NwsPointCache = MemoryCache()): WeatherRepository {
        val base = HttpClients.create("test-agent", cacheDir = null).newBuilder().addInterceptor(fake).build()
        return WeatherRepository(
            nws = NwsClient(base, { "SuperAwesomeMagicalWeather/test (tests)" }),
            owm = OwmClient(base),
            weewx = WeeWxClient(HttpClients.localServerClients(base)),
            pointCache = cache,
            clock = { now },
            backupAlerts = BackupAlerts(base),
        )
    }

    private val unavailable = """{"type":"https://api.weather.gov/problems/ApplicationUnavailable","title":"Application Unavailable","status":502}"""

    @Test
    fun weatherGovDownUsesTheBackup() = runTest {
        val fake = FakeNetwork().apply {
            on("api.weather.gov/alerts/active", code = 502, body = unavailable)
            on("mesonet.agron.iastate.edu/json/vtec_events_bypoint.php", body = iem)
        }
        val alerts = repo(fake).alerts(GeoPoint(43.2229, -71.0473))
        assertEquals(listOf("Flood Watch", "High Wind Warning"), alerts.map { it.event })
        assertTrue(fake.requests.last().url.queryParameter("lat") == "43.2229")
    }

    @Test
    fun bothDownIsAFailureNeverAnEmptyList() = runTest {
        val fake = FakeNetwork().apply {
            on("api.weather.gov/alerts/active", code = 502, body = unavailable)
            on("mesonet.agron.iastate.edu/json/", code = 503, body = "down")
        }
        assertFailsWith<Exception> { repo(fake).alerts(GeoPoint(43.2229, -71.0473)) }
    }

    @Test
    fun aRefreshDuringTheOutageSaysAlertsWerentChecked() = runTest {
        // The forecast comes through, but the alerts don't, from either source.
        val fake = FakeNetwork().apply {
            on("/points/39.7456,-97.0892", body = Nws.point)
            on("/gridpoints/TOP/32,81/stations", body = Nws.stations)
            on("/stations/KMYZ/observations/latest", body = Nws.observation())
            on("/gridpoints/TOP/32,81/forecast/hourly", body = Nws.hourly)
            on("/gridpoints/TOP/32,81/forecast", body = Nws.daily)
            on("/gridpoints/TOP/32,81", body = Nws.grid)
            on("/alerts/active?point=39.7456,-97.0892", code = 502, body = unavailable)
            on("mesonet.agron.iastate.edu/json/", code = 503, body = "down")
        }
        val snapshot = repo(fake).fetch(SavedLocation("home", "Home", 39.74561, -97.08923), SourceConfig(), FetchPlan.FULL)
        assertTrue(snapshot.alertsCheckFailed)
        assertTrue(snapshot.alertsAvailable)
        assertTrue(snapshot.alertsUnchecked(now))
        assertFalse(Section.ALERTS in snapshot.sectionTimes)
    }

    @Test
    fun oldAlertsArentShownAsCurrent() {
        val checked = WeatherSnapshot("home", now, "America/New_York", sectionTimes = mapOf(Section.ALERTS to now))
        assertFalse(checked.alertsUnchecked(now.plusSeconds(60 * 60)))
        // A refresh failing outright leaves the last snapshot on screen: after a while it no longer counts as checked.
        assertTrue(checked.alertsUnchecked(now.plusSeconds(80 * 60)))
        assertFalse(checked.copy(alertsAvailable = false).alertsUnchecked(now.plusSeconds(80 * 60)))
    }
}
