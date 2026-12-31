package com.weather.server

import com.weather.server.routes.loadAlerts
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The IEM backup for /api/alerts while weather.gov is down, and the source choice around it. */
class AlertsBackupTest {
    private val now = Instant.parse("2026-12-28T20:00:00Z")

    /** The sample the lead captured mid-storm, plus the per-zone repeat and the replaced watch. */
    private val sample = """{"events":[
        {"url":"/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=W&eventid=0003","issue":"2026-12-28T18:00:00Z","expire":"2026-12-29T06:00:00Z","eventid":3,"phenomena":"HW","hvtec_nwsli":null,"significance":"W","wfo":"GYX","name":"High Wind Warning","ph_name":"High Wind","sig_name":"Warning","ugc":"NHZ010"},
        {"url":"/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=W&eventid=0003","issue":"2026-12-28T18:00:00Z","expire":"2026-12-29T06:00:00Z","eventid":3,"phenomena":"HW","hvtec_nwsli":null,"significance":"W","wfo":"GYX","name":"High Wind Warning","ph_name":"High Wind","sig_name":"Warning","ugc":"NHZ014"},
        {"url":"/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=A&eventid=0002","issue":"2026-12-27T20:00:00Z","expire":"2026-12-28T17:00:00Z","eventid":2,"phenomena":"HW","hvtec_nwsli":null,"significance":"A","wfo":"GYX","name":"High Wind Watch","ph_name":"High Wind","sig_name":"Watch","ugc":"NHZ010"},
        {"url":"/vtec/?year=2026&wfo=KGYX&phenomena=CF&significance=Y&eventid=0007","issue":"2026-12-28T19:00:00Z","expire":"2026-12-29T09:00:00Z","eventid":7,"phenomena":"CF","hvtec_nwsli":null,"significance":"Y","wfo":"GYX","name":"Coastal Flood Advisory","ph_name":"Coastal Flood","sig_name":"Advisory","ugc":"NHZ014"},
        {"url":"https://evil.example/phish","issue":"2026-12-28T19:00:00Z","expire":"2026-12-29T09:00:00Z","eventid":9,"phenomena":"WS","hvtec_nwsli":null,"significance":"W","wfo":"GYX","ph_name":"Winter Storm","sig_name":"Warning","ugc":"NHZ010"}
    ]}"""

    @Test
    fun parsesLiveEventsOncePerVtecEvent() {
        val alerts = IemAlerts.parse(LenientJson.parseToJsonElement(sample), now)
        // The expired watch (replaced by the warning) is gone; the warning is listed once.
        assertEquals(listOf("High Wind Warning", "Winter Storm Warning", "Coastal Flood Advisory"), alerts.map { it.event })
        val hw = alerts.first()
        assertEquals("iem:GYX.HW.W.3", hw.id)
        assertEquals("GYX.HW.W.3", hw.eventKey)
        assertEquals("NWS GYX", hw.senderName)
        assertEquals("2026-12-28T18:00:00Z", hw.onset)
        assertEquals("2026-12-29T06:00:00Z", hw.ends)
        assertEquals("2026-12-29T06:00:00Z", hw.expires)
        assertEquals("NHZ010, NHZ014", hw.areaDesc)
        assertTrue(hw.description!!.contains("Iowa Environmental Mesonet"))
        assertTrue(hw.description!!.contains("https://mesonet.agron.iastate.edu/vtec/?year=2026&wfo=KGYX&phenomena=HW&significance=W&eventid=0003"))
        assertEquals("warning", alertCategory(hw.event))
        assertEquals("advisory", alertCategory(alerts[2].event))
        // A name-less event is named from its parts; a foreign URL never becomes a link.
        val ws = alerts[1]
        assertTrue(!ws.description!!.contains("evil.example"))
        assertTrue(!ws.description!!.contains("http"))
    }

    @Test
    fun onlyRelativeVtecPathsBecomeLinks() {
        assertEquals("https://mesonet.agron.iastate.edu/vtec/?year=2026&eventid=1", IemAlerts.fullTextLink("/vtec/?year=2026&eventid=1"))
        listOf(null, "", "https://evil.example/vtec/", "//evil.example/vtec/", "/vtec/../admin", "/vtec//x", "/other/", "/vtec/ x", "/vtec/@evil").forEach {
            assertNull(it, IemAlerts.fullTextLink(it))
        }
    }

    @Test
    fun urlAsksForThreeDaysBackToTwoAhead() {
        assertEquals(
            "https://mesonet.agron.iastate.edu/json/vtec_events_bypoint.php?lat=43.2229&lon=-71.0473&sdate=2026-12-25&edate=2026-12-30",
            IemAlerts.url(43.2229, -71.0473, now),
        )
    }

    @Test
    fun nwsVtecGivesTheSameEventKey() {
        assertEquals("GYX.HW.W.3", NwsApi.vtecKeyOf("/O.CON.KGYX.HW.W.0003.000000T0000Z-261229T0600Z/"))
        assertNull(NwsApi.vtecKeyOf("/T.NEW.KGYX.HW.W.0003.000000T0000Z-261229T0600Z/")) // test product
        assertNull(NwsApi.vtecKeyOf(null))
    }

    private val warning = AlertOut("urn:1", "High Wind Warning", null, null, null, null, null, null,
        null, null, null, null, null, null, null, null, eventKey = "GYX.HW.W.3")

    @Test
    fun nwsAnswersFirst() = runBlocking {
        val body = loadAlerts(nws = { listOf(warning) }, backup = { fail("backup asked"); emptyList() })
        assertEquals("nws", body.source)
        assertEquals(1, body.alerts.size)
    }

    @Test
    fun backupStandsInFor5xxTimeoutsAndNetworkFailures() = runBlocking {
        listOf<Exception>(
            ApiError.upstream("502"),
            ApiError.upstreamTimeout("slow"),
            java.net.ConnectException("refused"),
        ).forEach { failure ->
            val body = loadAlerts(nws = { throw failure }, backup = { listOf(warning.copy(id = "iem:GYX.HW.W.3")) })
            assertEquals("iem", body.source)
            assertEquals("iem:GYX.HW.W.3", body.alerts.single().id)
        }
    }

    @Test
    fun aWeatherGov4xxIsStillNoCoverage() = runBlocking {
        try {
            loadAlerts(nws = { throw HttpStatusException(404, "upstream") }, backup = { fail("backup asked"); emptyList() })
            fail("expected no_coverage")
        } catch (e: ApiError) {
            assertEquals("no_coverage", e.code)
        }
    }

    @Test
    fun bothFailingIsAnErrorNeverAnEmptyList() = runBlocking {
        try {
            loadAlerts(nws = { throw ApiError.upstream("down") }, backup = { throw ApiError.upstream("also down") })
            fail("expected an error")
        } catch (e: ApiError) {
            assertEquals(502, e.status.value)
        }
    }

    @Test
    fun aSourceFlipDoesNotRepeatTheNotification() {
        val zone = ZoneId.of("America/New_York")
        val sub = Subscription(
            token = "t".repeat(32), endpoint = "https://fcm.googleapis.com/fcm/send/x", p256dh = "x", auth = "y",
            place = PushPlace(43.2, -71.0), createdAt = "2026-12-01T00:00:00Z",
        )
        val (first, keys) = planEvents(sub, AlertsBody(listOf(warning)), null, zone, now)
        assertEquals(1, first.size)
        val iem = AlertsBody(listOf(warning.copy(id = "iem:GYX.HW.W.3")), source = "iem")
        val (second, moreKeys) = planEvents(sub.copy(dedup = keys.toMutableList()), iem, null, zone, now)
        assertTrue(second.isEmpty())
        // A store from before VTEC keys (only "alert|<id>") learns the event key without re-sending.
        val legacy = sub.copy(dedup = mutableListOf("alert|urn:1"))
        val (third, learned) = planEvents(legacy, AlertsBody(listOf(warning)), null, zone, now)
        assertTrue(third.isEmpty())
        assertEquals(listOf("vtec|GYX.HW.W.3"), learned)
        assertTrue(moreKeys.contains("alert|iem:GYX.HW.W.3"))
    }
}
