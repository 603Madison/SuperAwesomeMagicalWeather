package com.weather.server

import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.testApplication
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermission
import java.time.Instant
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The subscriptions store and the four /api/notify routes, fully offline (no pushes are sent). */
class SubscriptionsTest {
    private fun tempDir(): File = Files.createTempDirectory("samw-subs").toFile().apply { deleteOnExit() }
    private fun b64url(size: Int) = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(size) { (it % 251).toByte() })
    private val p256 = b64url(65)
    private val auth16 = b64url(16)
    private val endpoint = "https://fcm.googleapis.com/fcm/send/v1key"

    private fun subscribeBody(
        ep: String = endpoint,
        p25: String = p256,
        authKey: String = auth16,
        place: String = """{"lat":40.56,"lon":-81.83,"name":"Barnington"}""",
        prefs: String = """{"warning":true,"watch":true,"advisory":false,"statement":false,"rainSoon":true,"tonight":false}""",
    ) = """{"endpoint":"$ep","p256dh":"$p25","auth":"$authKey","name":null,"place":$place,"prefs":$prefs}"""

    // --- the store ---

    @Test
    fun storeRoundTripsUpsertsByEndpointAndWritesOwnerOnlyAtomically() {
        val dir = tempDir()
        val store = Subscriptions(dir)
        val token = store.subscribe(endpoint, p256, auth16, "Pixel", PushPlace(40.56, -81.83, "Barnington"), PushPrefs())
        assertEquals(32, token.length)
        assertTrue(token.all { it in '0'..'f' }) // 128 bits of hex, as the contract fixes
        val file = store.file
        assertTrue(file.isFile)
        assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE), Files.getPosixFilePermissions(file.toPath()))
        assertNull(dir.listFiles()?.firstOrNull { it.name.endsWith(".tmp") }) // renamed in, not overwritten

        // Upsert by endpoint: the returning browser keeps its token and creation time…
        val again = store.subscribe(endpoint, p256, auth16, "Pixel 9", PushPlace(40.56, -81.83, "Barnington"), PushPrefs(advisory = true))
        assertEquals(token, again)
        val kept = store.findByToken(token)!!
        assertEquals("Pixel 9", kept.name)
        assertTrue(kept.prefs.advisory)
        assertTrue(Instant.parse(kept.createdAt).isAfter(Instant.EPOCH))
        // …while a second endpoint is its own subscription.
        store.subscribe("https://push.example.com/b", p256, auth16, null, PushPlace(33.95, -83.37, "Athens"), PushPrefs())
        assertEquals(2, store.snapshot().size)

        // A fresh store on the same dir reloads everything (that's the whole persistence story).
        val reloaded = Subscriptions(dir)
        assertEquals(2, reloaded.snapshot().size)
        assertEquals(token, reloaded.snapshot().first { it.endpoint == endpoint }.token)
        assertTrue(reloaded.removeByEndpoint("https://push.example.com/b"))
        assertFalse(reloaded.removeByEndpoint("https://push.example.com/b")) // idempotent
        assertEquals(1, Subscriptions(dir).snapshot().size) // saved after mutation, visibly
    }

    @Test
    fun corruptStoreStartsEmptyAndStaysUsable() {
        val dir = tempDir()
        File(dir, "subscriptions.json").writeText("this is not json {{{")
        val store = Subscriptions(dir)
        assertEquals(emptyList<Subscription>(), store.snapshot())
        store.subscribe(endpoint, p256, auth16, null, PushPlace(1.0, 2.0, null), PushPrefs())
        assertEquals(1, Subscriptions(dir).snapshot().size) // the next write healed the file
    }

    @Test
    fun pendingServesUnreadWithinTwelveHoursTwelveItemsAndMarksRead() {
        val dir = tempDir()
        val store = Subscriptions(dir)
        val token = store.subscribe(endpoint, p256, auth16, null, PushPlace(40.56, -81.83, "B"), PushPrefs())
        val now = Instant.parse("2026-12-19T21:00:00Z")
        val events = (1..15).map { i ->
            QueuedEvent(id = "e$i", kind = "alert", title = "T$i", body = "b", url = "/", time = now.minusSeconds(i * 60L).toString(), threadId = "urn:a$i")
        } + listOf(
            QueuedEvent(id = "ancient", kind = "alert", title = "Old", body = "b", url = "/", time = now.minusSeconds(13 * 3_600).toString()),
            QueuedEvent(id = "already", kind = "alert", title = "Read", body = "b", url = "/", time = now.minusSeconds(60).toString(), read = true),
        )
        store.appendEvents(token, events, events.map { "alert|${it.id}" })

        val served = store.pending(token, now)!!
        assertEquals(12, served.size) // ≤12, newest first; the 13-h-old and the read item never show
        assertEquals("e1", served.first().id)
        assertEquals("e12", served.last().id)
        assertEquals("urn:a1", served.first().threadId)
        assertEquals(emptyList<QueuedEvent>(), store.pending(token, now)) // fetching marked them read
        assertNull(store.pending("0".repeat(32), now)) // unknown token → nothing (the route 401s)
    }

    // --- the routes ---

    @Test
    fun subscribeFlowMatchesTheContract() = testApplication {
        val dir = tempDir()
        val services = Services(ServerConfig(dataDir = dir, port = 0))
        application { module(services) }
        try {
            val vapid = LenientJson.parseToJsonElement(client.get("/api/notify/vapid").bodyAsText()).asObj()!!
            assertEquals(setOf("publicKey"), vapid.keys)
            val raw = Base64.getUrlDecoder().decode(vapid.str("publicKey")!!)
            assertEquals(65, raw.size)
            assertEquals(0x04, raw[0].toInt())
            val vapidFile = File(dir, "vapid.json")
            assertEquals(setOf("privateKey", "publicKey"), LenientJson.parseToJsonElement(vapidFile.readText()).asObj()?.keys)
            assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE), Files.getPosixFilePermissions(vapidFile.toPath()))

            val created = client.post("/api/notify/subscribe") { setBody(subscribeBody()) }
            assertEquals(HttpStatusCode.Created, created.status)
            val body = LenientJson.parseToJsonElement(created.bodyAsText()).asObj()!!
            assertEquals(setOf("token"), body.keys)
            val token = body.str("token")!!
            assertEquals(32, token.length)
            val subsFile = File(dir, "subscriptions.json")
            assertTrue(subsFile.isFile) // the store appears on the first subscribe
            assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE), Files.getPosixFilePermissions(subsFile.toPath()))

            // pending on a fresh subscription: the contract shape, empty queue.
            val pending = client.get("/api/notify/pending") { header("X-SAMW-Push-Token", token) }
            assertEquals(HttpStatusCode.OK, pending.status)
            assertTrue(LenientJson.parseToJsonElement(pending.bodyAsText()).asObj()!!.arr("items")!!.isEmpty())

            // unsubscribe is idempotent 204, and the subscription is really gone.
            assertEquals(HttpStatusCode.NoContent, client.post("/api/notify/unsubscribe") { setBody("""{"endpoint":"$endpoint"}""") }.status)
            assertEquals(HttpStatusCode.NoContent, client.post("/api/notify/unsubscribe") { setBody("""{"endpoint":"$endpoint"}""") }.status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/notify/pending") { header("X-SAMW-Push-Token", token) }.status)
            assertEquals(emptyList<Subscription>(), services.subscriptions.snapshot())
        } finally {
            services.close()
        }
    }

    @Test
    fun subscribeValidationRejectsWhatTheContractRefuses() = testApplication {
        val services = Services(ServerConfig(dataDir = tempDir(), port = 0))
        application { module(services) }
        try {
            suspend fun reject(body: String, label: String) {
                val response = client.post("/api/notify/subscribe") { setBody(body) }
                assertEquals("expected 400 for $label", HttpStatusCode.BadRequest, response.status)
                assertEquals("bad_request", LenientJson.parseToJsonElement(response.bodyAsText()).asObj()?.str("error"))
            }
            reject(subscribeBody(ep = "http://fcm.googleapis.com/fcm/send/x"), "a plain http endpoint")
            reject(subscribeBody(ep = "ftp://push.example.com/x"), "a non-http scheme")
            reject(subscribeBody(ep = "https://"), "an https URL without a host")
            reject(subscribeBody(ep = "push.example.com/x"), "a relative endpoint")
            reject(subscribeBody(p25 = b64url(64)), "64-byte p256dh")
            reject(subscribeBody(p25 = "not base64url!!"), "a broken base64url alphabet")
            reject(subscribeBody(authKey = b64url(17)), "17-byte auth")
            reject(subscribeBody(place = "null"), "a missing place")
            reject(subscribeBody(place = """{"lat":91.0,"lon":-81.0}"""), "latitude 91")
            reject(subscribeBody(place = """{"lat":40.0}"""), "a place without longitude")
            // The contract caps the body at 4 KB — both declared and actual sizes.
            val fat = subscribeBody().removeSuffix("}") + ""","junk":"${"y".repeat(4_600)}"}"""
            assertTrue(fat.toByteArray().size > 4_096)
            reject(fat, "a body over 4 KB")
            val notJson = client.post("/api/notify/subscribe") { setBody("hello") }
            assertEquals(HttpStatusCode.BadRequest, notJson.status)

            // pending needs the token header; garbage tokens are the 401 the contract implies.
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/notify/pending").status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/notify/pending") { header("X-SAMW-Push-Token", "zz") }.status)

            // None of this touched the store: nothing valid was ever submitted.
            assertEquals(emptyList<Subscription>(), services.subscriptions.snapshot())
            assertFalse(File(services.config.dataDir, "subscriptions.json").exists())
        } finally {
            services.close()
        }
    }
}
