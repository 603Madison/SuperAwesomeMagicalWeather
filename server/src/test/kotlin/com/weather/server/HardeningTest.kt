package com.weather.server

import com.weather.server.routes.parseBox
import com.weather.server.routes.snapBox
import com.weather.server.routes.weewxCovers
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import java.io.File
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The review fixes: request budgets, the push allowlist, cache coalescing, and the upstream query fixes. */
class HardeningTest {

    // --- OpenWeatherMap ---

    @Test
    fun owmUrlUsesLatLonParameters() {
        val url = Owm.currentUrl(43.2229, -71.0473, "abc123")
        assertTrue(url, url.contains("?lat=43.2229&lon=-71.0473&"))
        assertFalse(url.contains("latitude="))
        assertTrue(url.endsWith("&units=metric&appid=abc123"))
    }

    // --- WeeWX station radius ---

    @Test
    fun weewxOnlyServesPlacesWithinItsRadius() {
        val base = ServerConfig(dataDir = File("."), weewxUrl = "http://192.168.1.20/n.json", weewxLat = 43.2229, weewxLon = -71.0473)
        assertTrue(weewxCovers(base, 43.2229, -71.0473)) // at the station
        assertTrue(weewxCovers(base, 43.26, -71.0473)) // ~4 km north
        assertFalse(weewxCovers(base, 43.32, -71.0473)) // ~11 km: past the 8 km default
        assertFalse(weewxCovers(base, 33.9585, -83.3775)) // Georgia, the old bug
        assertTrue(weewxCovers(base.copy(weewxRadiusKm = 16.0), 43.32, -71.0473))
        // No station location: the station is never used. No URL: never either.
        assertFalse(weewxCovers(base.copy(weewxLat = null), 43.2229, -71.0473))
        assertFalse(weewxCovers(base.copy(weewxUrl = null), 43.2229, -71.0473))
        val env = ServerConfig.fromEnvironment(
            mapOf("SAMW_WEEWX_LAT" to "43.2", "SAMW_WEEWX_LON" to "-71.0", "SAMW_WEEWX_RADIUS_KM" to "5"),
        )
        assertEquals(43.2, env.weewxLat!!, 0.0)
        assertEquals(5.0, env.weewxRadiusKm, 0.0)
        assertNull(ServerConfig.fromEnvironment(mapOf("SAMW_WEEWX_LAT" to "NaN")).weewxLat)
    }

    // --- Web Push endpoints ---

    @Test
    fun pushEndpointsMustBeOnABrowserPushService() {
        listOf(
            "https://fcm.googleapis.com/fcm/send/abc:def",
            "https://android.googleapis.com/gcm/send/abc",
            "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
            "https://web.push.apple.com/QGx9abc",
            "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
            "https://fcm.googleapis.com:443/fcm/send/x",
        ).forEach { assertTrue(it, PushEndpoints.isAllowed(it)) }
        listOf(
            "http://fcm.googleapis.com/fcm/send/abc", // not https
            "https://fcm.googleapis.com:8443/fcm/send/abc", // another port
            "https://127.0.0.1/push",
            "https://192.168.1.1/admin",
            "https://push.example.com/v1/key",
            "https://fcm.googleapis.com.evil.example/x", // suffix trick
            "https://evilfcm.googleapis.com.example/x",
            "https://notify.windows.com/w", // WNS only as a regional subdomain
            "https://user:pw@fcm.googleapis.com/fcm/send/abc", // user info
            "not a url",
            "https://fcm.googleapis.com/" + "a".repeat(2_100),
        ).forEach { assertFalse(it, PushEndpoints.isAllowed(it)) }
    }

    @Test
    fun subscribeRefusesForeignEndpointsAndCapsTheStore() = testApplication {
        val dir = Files.createTempDirectory("samw-sub").toFile().apply { deleteOnExit() }
        val services = Services(ServerConfig(dataDir = dir, port = 0, maxSubscriptions = 1, subscribeRateLimitPerHour = 3))
        application { module(services) }
        val p256dh = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(65) { 4 })
        val auth = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(16) { 1 })
        suspend fun subscribe(endpoint: String) = client.post("/api/notify/subscribe") {
            contentType(ContentType.Application.Json)
            setBody("""{"endpoint":"$endpoint","p256dh":"$p256dh","auth":"$auth","place":{"lat":43.2,"lon":-71.0}}""")
        }.status.value
        try {
            assertEquals(400, subscribe("https://10.0.0.5:8080/hook"))
            assertEquals(201, subscribe("https://fcm.googleapis.com/fcm/send/one"))
            assertEquals(201, subscribe("https://fcm.googleapis.com/fcm/send/one")) // the same browser updates itself
            assertEquals(503, subscribe("https://fcm.googleapis.com/fcm/send/two")) // the store is full
            assertEquals(429, subscribe("https://fcm.googleapis.com/fcm/send/one")) // 3 an hour per address
        } finally {
            services.close()
        }
    }

    // --- rate limiting ---

    @Test
    fun tokenBucketRefillsOverTime() {
        var clock = 0L
        val limiter = RateLimiter(capacity = 3.0, perMinute = 60.0, now = { clock })
        repeat(3) { assertTrue(limiter.tryAcquire("a")) }
        assertFalse(limiter.tryAcquire("a"))
        assertTrue(limiter.tryAcquire("b")) // per client
        assertEquals(1, limiter.retryAfterSeconds("a"))
        clock += 1_000 // one token a second
        assertTrue(limiter.tryAcquire("a"))
        assertFalse(limiter.tryAcquire("a"))
        clock += 60_000 // never more than the burst
        repeat(3) { assertTrue(limiter.tryAcquire("a")) }
        assertFalse(limiter.tryAcquire("a"))
        // Zero turns it off.
        val off = RateLimiter.perMinute(0)
        repeat(1_000) { assertTrue(off.tryAcquire("a")) }
    }

    @Test
    fun limiterForgetsIdleClientsWhenFull() {
        var clock = 0L
        val limiter = RateLimiter(capacity = 2.0, perMinute = 2.0, now = { clock }, maxKeys = 10)
        repeat(10) { limiter.tryAcquire("c$it") }
        clock += 120_000 // all refilled
        limiter.tryAcquire("new")
        assertTrue(limiter.size <= 10)
    }

    @Test
    fun ipv6ClientsAreKeyedByTheirSlash64() {
        assertEquals("2001:db8:1:2::/64", clientKeyOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd"))
        assertEquals(clientKeyOf("2001:db8:1:2::1"), clientKeyOf("[2001:db8:1:2:ffff::9]"))
        assertEquals("203.0.113.7", clientKeyOf("203.0.113.7"))
    }

    @Test
    fun apiAnswers429PastTheBudgetButNeverLimitsTheHealthcheck() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0, rateLimitPerMin = 3))
        application { module(services) }
        try {
            // Bad requests still spend tokens: the budget is per request, not per success.
            repeat(3) { assertEquals(400, client.get("/api/current?lat=x&lon=y").status.value) }
            val limited = client.get("/api/current?lat=x&lon=y")
            assertEquals(429, limited.status.value)
            assertTrue(limited.headers["Retry-After"]!!.toLong() >= 1)
            repeat(5) { assertEquals(200, client.get("/api/health").status.value) }
        } finally {
            services.close()
        }
    }

    @Test
    fun forwardedForIsIgnoredUnlessTheProxyIsTrusted() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0, rateLimitPerMin = 1))
        application { module(services) }
        try {
            assertEquals(400, client.get("/api/current?lat=x") { headers.append("X-Forwarded-For", "198.51.100.1") }.status.value)
            // A different claimed address is still the same TCP peer: limited.
            assertEquals(429, client.get("/api/current?lat=x") { headers.append("X-Forwarded-For", "198.51.100.2") }.status.value)
        } finally {
            services.close()
        }
    }

    @Test
    fun trustedProxyKeysByTheAddressTheProxyAppended() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0, rateLimitPerMin = 1, trustProxy = true))
        application { module(services) }
        try {
            assertEquals(400, client.get("/api/current?lat=x") { headers.append("X-Forwarded-For", "6.6.6.6, 198.51.100.1") }.status.value)
            assertEquals(400, client.get("/api/current?lat=x") { headers.append("X-Forwarded-For", "198.51.100.2") }.status.value)
            // The forged first entry changed, the proxy-appended one didn't: limited.
            assertEquals(429, client.get("/api/current?lat=x") { headers.append("X-Forwarded-For", "7.7.7.7, 198.51.100.1") }.status.value)
        } finally {
            services.close()
        }
    }

    // --- TtlCache ---

    @Test
    fun concurrentMissesShareOneLoad() = runBlocking {
        val cache = TtlCache()
        val loads = AtomicInteger()
        val gate = CompletableDeferred<Unit>()
        val callers = (1..20).map {
            async {
                cache.getOrLoad("k", 60_000) {
                    loads.incrementAndGet()
                    gate.await()
                    "value"
                }
            }
        }
        kotlinx.coroutines.yield()
        gate.complete(Unit)
        assertEquals(List(20) { "value" }, callers.awaitAll())
        assertEquals(1, loads.get())
    }

    @Test
    fun aFailedSharedLoadFailsItsWaitersAndIsNotCached() = runBlocking {
        val cache = TtlCache()
        val gate = CompletableDeferred<Unit>()
        val callers = (1..5).map {
            async {
                runCatching { cache.getOrLoad<String>("k", 60_000) { gate.await(); throw ApiError.upstream("down") } }
            }
        }
        kotlinx.coroutines.yield()
        gate.complete(Unit)
        assertTrue(callers.awaitAll().all { it.isFailure })
        assertEquals("ok", cache.getOrLoad("k", 60_000) { "ok" })
    }

    @Test
    fun cacheStaysWithinItsSizeBound() = runBlocking {
        var clock = 0L
        val cache = TtlCache(now = { clock }, maxEntries = 100)
        for (n in 0 until 1_000) {
            clock++
            cache.getOrLoad<Int>("k$n", 60_000) { n }
        }
        assertTrue("size ${cache.size}", cache.size <= 100)
        assertNull(cache.peek<Int>("k0")) // the oldest went first
        assertEquals(999, cache.peek<Int>("k999"))
    }

    @Test
    fun perValueLifetimeAndStaleLimit() = runBlocking {
        var clock = 0L
        val cache = TtlCache(now = { clock })
        cache.getOrLoad("a", { v: String -> if (v == "short") 1_000L else 60_000L }, 5_000L) { "short" }
        clock = 1_500
        assertNull(cache.peek<String>("a")) // expired after its own short lifetime
        assertEquals("short", cache.getOrLoad<String>("a", { _: String -> 1_000L }, 5_000L) { throw ApiError.upstream("down") })
        clock = 10_000 // 9 s past expiry: beyond the 5 s stale limit
        try {
            cache.getOrLoad<String>("a", { _: String -> 1_000L }, 5_000L) { throw ApiError.upstream("down") }
            fail("stale beyond the limit must not be served")
        } catch (e: ApiError) {
            assertEquals("upstream", e.code)
        }
    }

    // --- /api/field box validation ---

    @Test
    fun fieldBoxValidation() {
        listOf(null, "", "1,2,3", "NaN,1,2,3", "-71,42,Infinity,43", "-200,42,-70,43", "-71,-95,-70,43",
            "-70,42,-71,43", "-71,43,-70,43", "-100,10,-30,20").forEach { raw ->
            try {
                parseBox(raw)
                fail("accepted $raw")
            } catch (e: ApiError) {
                assertEquals(400, e.status.value)
            }
        }
        assertEquals(listOf(-71.25, 42.75, -70.5, 43.5), snapBox(parseBox("-71.1,42.9,-70.6,43.4")))
        assertEquals(listOf(-180.0, 89.75, -179.75, 90.0), snapBox(parseBox("-180,89.9,-179.9,90")))
    }

    @Test
    fun fieldRouteRefusesNonFiniteBoxesWith400() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0))
        application { module(services) }
        try {
            assertEquals(400, client.get("/api/field?var=temp&bbox=NaN,42,-70,43").status.value)
            assertEquals(400, client.get("/api/field?var=temp&bbox=-71,42,-70,Infinity").status.value)
            assertEquals(400, client.get("/api/field?var=temp&bbox=-190,42,-170,43").status.value)
        } finally {
            services.close()
        }
    }

    // --- outages ---

    @Test
    fun outagesForAnUnlistedTownAreUnknownNotTheWholeUtility() {
        val feed = Outages.FeedResult(
            true,
            Outages.scanTree(
                LenientJson.parseToJsonElement(
                    """{"regions":[{"name":"Barrington","out":12,"total":9600},{"name":"Portsmouth","out":340,"total":41000}]}""",
                ),
            ),
        )
        val body = Outages.reportFrom(feed, "Lee")
        assertFalse(body.supported)
        assertNull(body.customersOut)
        assertEquals("Lee", body.town)
        assertEquals(listOf("Portsmouth", "Barrington"), body.nearby!!.map { it.name })
        val barrington = Outages.reportFrom(feed, "barrington")
        assertTrue(barrington.supported)
        assertEquals(12, barrington.customersOut)
        assertFalse(Outages.reportFrom(feed, null).supported)
        assertFalse(Outages.reportFrom(Outages.FeedResult(false, emptyList()), "Barrington").supported)
    }

    @Test
    fun outagesNeverAddACountyToTheTownInsideIt() {
        val tree = Outages.scanTree(
            LenientJson.parseToJsonElement(
                """{"areas":[{"name":"Strafford County","out":500,"total":60000,"towns":[
                     {"name":"Barrington","out":120,"total":4800},
                     {"name":"Dover","out":380,"total":15000}]},
                   {"name":"Rockingham County","out":40,"towns":[{"name":"Portsmouth","out":40}]}]}""",
            ),
        )
        assertEquals(listOf("Strafford County"), tree.first { it.region.name == "Barrington" }.ancestors)
        val feed = Outages.FeedResult(true, tree)
        val dover = Outages.reportFrom(feed, "Dover")
        assertEquals(380, dover.customersOut)
        // "strafford" loosely matches the county only: its own number, once.
        assertEquals(500, Outages.reportFrom(feed, "Strafford").customersOut)
        // Neighbours are towns, not the county totals that already contain them.
        assertEquals(listOf("Barrington", "Portsmouth"), dover.nearby!!.map { it.name })
        assertEquals("lee's mill script", Outages.normalizeTown("  Lee's   Mill<script>"))
    }

    // --- rain vs snow in the past series ---

    @Test
    fun pastRainIsOpenMeteosRainPlusShowersNotPrecipMinusSnow() {
        val payload = LenientJson.parseToJsonElement(
            """{"hourly":{"time":["2026-12-27T06:00","2026-12-27T07:00"],
                "precipitation":[3.0,2.0],"snowfall":[2.1,0.0],"rain":[0.0,1.5],"showers":[0.0,0.5]}}""",
        )
        val rows = OpenMeteo.parsePastHours(payload, now = "2026-12-27T09:00", hours = 48)
        assertEquals(0.0, rows[0].rainMm!!, 1e-9) // all snow: 3 mm water but no rain
        assertEquals(2.0, rows[1].rainMm!!, 1e-9)
        val none = OpenMeteo.parsePastHours(
            LenientJson.parseToJsonElement("""{"hourly":{"time":["2026-12-27T06:00"],"precipitation":[1.0]}}"""),
            now = "2026-12-27T09:00", hours = 48,
        )
        assertNull(none.single().rainMm)
    }

    // --- VAPID subject ---

    @Test
    fun vapidSubjectIsConfigurableAndValidated() {
        assertEquals(ServerConfig.DEFAULT_VAPID_SUBJECT, ServerConfig.fromEnvironment(emptyMap()).vapidSubject)
        assertEquals("mailto:ops@example.org", ServerConfig.fromEnvironment(mapOf("SAMW_VAPID_SUBJECT" to "mailto:ops@example.org")).vapidSubject)
        assertEquals("https://weather.example.org", ServerConfig.fromEnvironment(mapOf("SAMW_VAPID_SUBJECT" to "https://weather.example.org")).vapidSubject)
        // Apple refuses localhost contacts; unusable values fall back to the default.
        listOf("mailto:samw@localhost", "http://example.org", "ops@example.org", "mailto:a b@example.org").forEach {
            assertEquals(it, ServerConfig.DEFAULT_VAPID_SUBJECT, ServerConfig.fromEnvironment(mapOf("SAMW_VAPID_SUBJECT" to it)).vapidSubject)
        }
    }

    // --- CSP ---

    @Test
    fun cspForbidsBaseAndObjectInjection() = testApplication {
        val services = Services(ServerConfig(dataDir = File("."), port = 0))
        application { module(services) }
        try {
            val csp = client.get("/api/health").headers["Content-Security-Policy"]!!
            assertTrue(csp, csp.contains("base-uri 'none'") && csp.contains("object-src 'none'"))
            assertTrue(csp.contains("script-src 'self'"))
        } finally {
            services.close()
        }
    }
}
