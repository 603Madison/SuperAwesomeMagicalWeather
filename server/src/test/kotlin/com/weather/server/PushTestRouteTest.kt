package com.weather.server

import com.sun.net.httpserver.HttpServer
import com.weather.server.routes.PendingTokenHeader
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.server.testing.testApplication
import java.net.InetSocketAddress
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** POST /api/notify/test and the deep links queued items carry (web/public/sw.js reads them). */
class PushTestRouteTest {

    @Test
    fun placeLinkMatchesTheServiceWorkersForm() {
        assertEquals("/today?lat=43.2229&lon=-71.0473&name=Lee%20%26%20Durham", placeLink(PushPlace(43.22291, -71.04733, "Lee & Durham")))
        assertEquals("/today?lat=40.5600&lon=-81.8300", placeLink(PushPlace(40.56, -81.83, null)))
        assertEquals("/today?lat=-33.8688&lon=151.2093", placeLink(PushPlace(-33.8688, 151.2093, " ")))
    }

    @Test
    fun rainAndTonightItemsLinkToTheirPlace() {
        val sub = Subscription(
            token = "t".repeat(32), endpoint = "https://fcm.googleapis.com/fcm/send/x", p256dh = "x", auth = "y",
            place = PushPlace(43.2229, -71.0473, "Barrington"), prefs = PushPrefs(tonight = true),
            createdAt = "2026-12-01T00:00:00Z",
        )
        val now = Instant.parse("2026-12-19T19:20:00Z")
        val rain = NowcastBody(listOf(now.epochSecond), listOf(1.0), listOf(0.0))
        val (events, _) = planEvents(sub, null, rain, ZoneId.of("UTC"), now)
        assertEquals(listOf("rain", "tonight"), events.map { it.kind })
        events.forEach { assertEquals("/today?lat=43.2229&lon=-71.0473&name=Barrington", it.url) }
    }

    @Test
    fun testPushQueuesAnItemPokesAndIsRateLimited() = testApplication {
        val pokes = AtomicInteger()
        val push = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/push") { exchange ->
                pokes.incrementAndGet()
                exchange.sendResponseHeaders(201, -1)
                exchange.close()
            }
            start()
        }
        val dir = Files.createTempDirectory("samw-test-push").toFile().apply { deleteOnExit() }
        // The local stand-in isn't a real push service: widen the allowlist for this test only.
        val services = Services(ServerConfig(dataDir = dir, port = 0, upstreamTimeoutMs = 2_000), pushEndpointAllowed = { true })
        application { module(services) }
        try {
            val token = services.subscriptions.subscribe(
                "http://127.0.0.1:${push.address.port}/push", "x", "y", null,
                PushPlace(43.2229, -71.0473, "Barrington"), PushPrefs(),
            )
            assertEquals(401, client.post("/api/notify/test").status.value) // no token
            assertEquals(401, client.post("/api/notify/test") { header(PendingTokenHeader, "0".repeat(32)) }.status.value)

            assertEquals(202, client.post("/api/notify/test") { header(PendingTokenHeader, token) }.status.value)
            assertEquals(1, pokes.get())
            val item = services.subscriptions.findByToken(token)!!.queue.single()
            assertEquals("test", item.kind)
            assertEquals("SuperAwesomeMagicalWeather: it works", item.title)
            assertEquals("Notifications from this server reach this browser.", item.body)
            assertEquals("/today?lat=43.2229&lon=-71.0473&name=Barrington", item.url)
            assertEquals("samw-test", item.threadId)

            val again = client.post("/api/notify/test") { header(PendingTokenHeader, token) }
            assertEquals(429, again.status.value)
            assertTrue(again.headers["Retry-After"]!!.toLong() >= 1)
            assertEquals(1, pokes.get())
        } finally {
            push.stop(0)
            services.close()
        }
    }
}
