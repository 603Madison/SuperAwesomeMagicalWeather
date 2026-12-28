package com.weather.server

import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneId
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The five-minute tick's pure planning, plus one offline end-to-end retry-and-drop run. */
class NotifySchedulerTest {
    private val zone = ZoneId.of("America/New_York")

    private fun alert(id: String, event: String, headline: String? = "Heavy snow expected") =
        AlertOut(id, event, headline, "Full description text", null, "Severe", "Expected", "Likely",
            null, null, null, null, null, "Some County", "NWS Somewhere", null)

    private fun sub(prefs: PushPrefs = PushPrefs(), dedup: List<String> = emptyList()) = Subscription(
        token = "t".repeat(32),
        endpoint = "https://push.example.com/v1/key",
        p256dh = "x",
        auth = "y",
        name = null,
        place = PushPlace(40.56, -81.83, "Barnington"),
        prefs = prefs,
        dedup = dedup.toMutableList(),
        createdAt = "2026-12-01T00:00:00Z",
    )

    @Test
    fun alertCategoriesMirrorTheSharedMapping() {
        // Kept in sync with core alerts/AlertClassifier.kt and web api.ts alertCategory (commented).
        assertEquals("warning", alertCategory("Winter Storm Warning"))
        assertEquals("warning", alertCategory("Tornado Warning"))
        assertEquals("warning", alertCategory("Evacuation Immediate"))
        assertEquals("warning", alertCategory("Civil Danger Warning"))
        assertEquals("warning", alertCategory("Blizzard Emergency")) // ends with "emergency"
        assertEquals("watch", alertCategory("Tornado Watch"))
        assertEquals("advisory", alertCategory("Dense Fog Advisory"))
        assertEquals("statement", alertCategory("Special Weather Statement"))
        assertEquals("statement", alertCategory("Space Weather Outlook"))
        assertEquals("other", alertCategory("Air Quality Alert"))
    }

    @Test
    fun eventsRespectCategoryPrefsAndDedupKeys() {
        val now = Instant.parse("2026-12-19T21:00:00Z")
        val alerts = AlertsBody(
            listOf(
                alert("urn:warning", "Winter Storm Warning"),
                alert("urn:watch", "Flood Watch"),
                alert("urn:advisory", "Dense Fog Advisory"),
                alert("urn:other", "Air Quality Alert"),
            ),
        )
        val prefs = PushPrefs(warning = true, watch = false, advisory = true, statement = true, rainSoon = false, tonight = false)
        val (events, keys) = planEvents(sub(prefs), alerts, null, zone, now)
        // Only the warning + advisory pass; the watch is off, "other" has no preference bucket.
        assertEquals(listOf("alert", "alert"), events.map { it.kind })
        assertEquals(listOf("Winter Storm Warning", "Dense Fog Advisory"), events.map { it.title })
        assertEquals("Heavy snow expected", events.first().body) // alert items carry the NWS text
        assertEquals("urn:warning", events.first().threadId)
        assertEquals(listOf("alert|urn:warning", "alert|urn:advisory"), keys)

        // Second tick with those keys remembered: the same alerts queue nothing again.
        val repeat = planEvents(sub(prefs, dedup = keys), alerts, null, zone, now)
        assertTrue(repeat.first.isEmpty() && repeat.second.isEmpty())
    }

    @Test
    fun rainFiresOncePerLocalHourBlockOnTheMobileThreshold() {
        val now = Instant.parse("2026-12-19T21:05:00Z") // 16:05 local EST
        val rain = NowcastBody(
            time = listOf(now.epochSecond, now.epochSecond + 900, now.epochSecond + 1_800, now.epochSecond + 2_700),
            precipMm = listOf(0.0, 0.0, 0.2, 0.0), // 0.2 mm at +30 min: inside the window
            snowCm = List(4) { 0.0 },
        )
        val (events, keys) = planEvents(sub(), null, rain, zone, now)
        assertEquals(listOf("rain"), events.map { it.kind })
        assertEquals("", events.single().body) // trigger only: the app writes the wording itself
        assertEquals("rain-2026121916", keys.single()) // dedup key: place-local hour block
        assertEquals(keys.single(), events.single().threadId)

        // Same hour block later: suppressed by the stored key; rain below 0.1 mm never fires.
        val later = planEvents(sub(dedup = keys), null, rain, zone, now.plusSeconds(600))
        assertTrue(later.first.isEmpty())
        val drizzle = rain.copy(precipMm = listOf(0.0, 0.0, 0.09, 0.0))
        assertTrue(planEvents(sub(), null, drizzle, zone, now).first.isEmpty())
        // And prefs.rainSoon=false stays quiet.
        val quiet = PushPrefs(rainSoon = false)
        assertTrue(planEvents(sub(quiet), null, rain, zone, now).first.isEmpty())
    }

    @Test
    fun hasRainIn30FollowsTheThirtyMinuteWindow() {
        val now = Instant.parse("2026-12-19T21:00:00Z")
        // Steps are relative offsets: the body must carry absolute unix seconds, like the API.
        fun body(vararg steps: Pair<Long, Double>) = NowcastBody(steps.map { now.epochSecond + it.first }, steps.map { it.second }.toList(), steps.map { 0.0 })
        assertTrue(body(-600L to 0.2).hasRainIn30(now)) // the current block (started 10 min ago)
        assertTrue(body(1_790L to 0.1).hasRainIn30(now)) // exactly at 0.1 mm, just inside 30 min
        assertTrue(!body(1_860L to 5.0).hasRainIn30(now)) // 31 min out: too far for a heads-up
        assertTrue(!body(600L to 0.09).hasRainIn30(now))
        assertTrue(!body(0L to 0.0).hasRainIn30(now))
    }

    @Test
    fun tonightFiresOnTheFirstTickAtOrAfter1915OncePerDay() {
        val prefs = PushPrefs(tonight = true, rainSoon = false)
        val utc = ZoneId.of("UTC")
        fun at(h: Int, m: Int): Instant = Instant.parse("2026-12-19T${"%02d".format(h)}:${"%02d".format(m)}:00Z")
        // 19:17 place-local (UTC here): the first tick past 19:15 queues the trigger…
        val (events, keys) = planEvents(sub(prefs), null, null, utc, at(19, 17))
        assertEquals(listOf("tonight"), events.map { it.kind })
        assertEquals("", events.single().title) // kind only, no text (contract)
        assertEquals("tonight-2026-12-19", keys.single())
        // …a tick that lands later (ticks drift; the server restarted) still sends: no window to miss.
        assertEquals(listOf("tonight"), planEvents(sub(prefs), null, null, utc, at(19, 21)).first.map { it.kind })
        assertEquals(listOf("tonight"), planEvents(sub(prefs), null, null, utc, at(22, 40)).first.map { it.kind })
        // 19:10 is too early, 23:00 too late, and the day never repeats (dedup key or stored date).
        assertTrue(planEvents(sub(prefs), null, null, utc, at(19, 10)).first.isEmpty())
        assertTrue(planEvents(sub(prefs), null, null, utc, at(23, 0)).first.isEmpty())
        assertTrue(planEvents(sub(prefs, dedup = keys), null, null, utc, at(19, 17)).first.isEmpty())
        val sentToday = sub(prefs).copy(tonightSentOn = "2026-12-19")
        assertTrue(planEvents(sentToday, null, null, utc, at(20, 0)).first.isEmpty())
        // The next day is a new day.
        assertEquals(1, planEvents(sentToday, null, null, utc, at(19, 15).plusSeconds(86_400)).first.size)
        // Disabled preference: silence at 19:16 sharp.
        assertTrue(planEvents(sub(PushPrefs(tonight = false, rainSoon = false)), null, null, utc, at(19, 16)).first.isEmpty())
    }

    @Test
    fun tickQueuesAlertsAndDropsAnUnreachableEndpointAfterTwoRetries() = runBlocking {
        val dir = Files.createTempDirectory("samw-tick").toFile().apply { deleteOnExit() }
        val services = Services(ServerConfig(dataDir = dir, port = 0, upstreamTimeoutMs = 2_000), pushEndpointAllowed = { true })
        try {
            // https to the discard port: connection refused, instantly, and offline (no push is
            // ever sent anywhere real). The scheduling bookkeeping is what this drives.
            val token = services.subscriptions.subscribe(
                "https://127.0.0.1:9/push", "x", "y", null, PushPlace(40.56, -81.83, "Barnington"),
                PushPrefs(warning = true, watch = true, rainSoon = false, tonight = false),
            )
            // Seed the shared caches the tick reuses — no live NWS/Open-Meteo from a test.
            val key = Params.key(40.56, -81.83)
            services.cache.put("place:$key", com.weather.server.routes.ResolvedPlace(null, emptyList(), outside = true), CacheTtl.POINT_MS)
            services.cache.put(
                "alerts:$key",
                AlertsBody(listOf(alert("urn:w1", "Winter Storm Warning"))),
                CacheTtl.ALERTS_MS,
            )
            val scheduler = PushScheduler(services)
            val t0 = Instant.parse("2026-12-19T12:00:00Z")

            scheduler.tick(t0)
            var stored = services.subscriptions.findByToken(token)!!
            assertEquals(1, stored.queue.size) // the warning queued…
            assertEquals("alert", stored.queue.single().kind)
            assertEquals(listOf("alert|urn:w1"), stored.dedup)
            assertEquals(1, stored.retryCount) // …the poke failed once: retry 1

            scheduler.tick(t0.plusSeconds(300))
            stored = services.subscriptions.findByToken(token)!!
            assertEquals(1, stored.queue.size) // dedup: the same alert is not re-queued
            assertEquals(2, stored.retryCount)

            scheduler.tick(t0.plusSeconds(600))
            // "Other failures retry at most 2 more ticks, then drop": the subscription is gone.
            assertTrue(services.subscriptions.snapshot().none { it.token == token })
        } finally {
            services.close()
        }
    }

    private fun tempForVapid(): File = Files.createTempDirectory("samw-tick-v").toFile()

    @Test
    fun tickWithNoSubscriptionsWritesNothing() = runBlocking {
        val dir = tempForVapid()
        val services = Services(ServerConfig(dataDir = dir, port = 0))
        try {
            PushScheduler(services).tick(Instant.now())
            assertEquals(emptyList<Subscription>(), services.subscriptions.snapshot())
            // No visitors: no vapid.json, no subscriptions.json — the disk stays clean for tests.
            assertTrue(dir.list()?.toList()?.isEmpty() == true)
        } finally {
            services.close()
        }
    }
}
