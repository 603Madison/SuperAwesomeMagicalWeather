package com.weather.server.routes

import com.weather.server.ApiError
import com.weather.server.LenientJson
import com.weather.server.PushPlace
import com.weather.server.PokeResult
import com.weather.server.PushEndpoints
import com.weather.server.QueuedEvent
import com.weather.server.newId
import com.weather.server.placeLink
import com.weather.server.pokeSubscription
import java.time.Instant
import com.weather.server.PushPrefs
import com.weather.server.clientKey
import com.weather.server.Services
import com.weather.server.asObj
import com.weather.server.bool
import com.weather.server.dbl
import com.weather.server.obj
import com.weather.server.str
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.receiveText
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import kotlinx.serialization.Serializable

/**
 * The Web Push endpoints (docs/server-api.md "Notifications"). Browsers call these from the
 * service worker; everything they can make the server keep is this store — bounded, wipeable,
 * and never read by any other endpoint.
 */
fun Route.notifyRoutes(services: Services) {
    get("/api/notify/vapid") {
        // Touching the identity generates $SAMW_DATA_DIR/vapid.json on first use, as the contract says.
        call.respond(VapidPublicKey(services.vapid.publicKeyB64))
    }

    post("/api/notify/subscribe") {
        val body = smallJsonBody(call.limitedText(MAX_SUBSCRIBE_BODY))
        val endpoint = body.str("endpoint").orEmpty()
        val p256dh = body.str("p256dh").orEmpty()
        val auth = body.str("auth").orEmpty()
        if (endpoint.isEmpty()) throw ApiError.badRequest("A subscription needs its push endpoint.")
        val place = body.obj("place") ?: throw ApiError.badRequest("A subscription needs the place it watches.")
        val lat = place.dbl("lat")?.takeIf { it in -90.0..90.0 } ?: throw ApiError.badRequest("The subscription place needs a valid latitude.")
        val lon = place.dbl("lon")?.takeIf { it in -180.0..180.0 } ?: throw ApiError.badRequest("The subscription place needs a valid longitude.")
        requirePushServiceEndpoint(endpoint)
        requireRawKey(p256dh, 65, "p256dh")
        requireRawKey(auth, 16, "auth")
        // Per-address budget for new subscriptions (re-subscribing is what a browser does on every
        // settings change, so it's generous); the store itself refuses past its cap.
        if (!services.subscribeLimiter.tryAcquire(clientKey(call))) throw ApiError.tooManyRequests()
        val prefs = body.obj("prefs")
        val token = services.subscriptions.subscribe(
            endpoint = endpoint,
            p256dh = p256dh,
            auth = auth,
            name = body.str("name")?.take(MAX_LABEL)?.ifBlank { null },
            place = PushPlace(lat, lon, place.str("name")?.take(MAX_LABEL)?.ifBlank { null }),
            // Absent preferences fall back to the contract's example set (warn big, rain heads-up).
            prefs = PushPrefs(
                warning = prefs?.bool("warning") ?: true,
                watch = prefs?.bool("watch") ?: true,
                advisory = prefs?.bool("advisory") ?: false,
                statement = prefs?.bool("statement") ?: false,
                rainSoon = prefs?.bool("rainSoon") ?: true,
                tonight = prefs?.bool("tonight") ?: false,
            ),
        )
        // The token is revealed here, once; the browser keeps it for the pending endpoint.
        call.respond(HttpStatusCode.Created, PushToken(token))
    }

    post("/api/notify/unsubscribe") {
        // The endpoint is itself the secret; unsubscribing twice is as good as once (204 either way).
        val body = runCatching { LenientJson.parseToJsonElement(call.limitedText(MAX_SUBSCRIBE_BODY)).asObj() }.getOrNull()
        val endpoint = body?.str("endpoint")
        if (!endpoint.isNullOrBlank()) services.subscriptions.removeByEndpoint(endpoint)
        call.respond(HttpStatusCode.NoContent)
    }

    post("/api/notify/test") {
        // The settings page's "send a test": one queued item and one poke, about once a minute.
        val token = call.request.headers[PendingTokenHeader]?.trim()?.takeIf { TOKEN_SHAPE.matches(it) }
            ?: throw ApiError.unauthorized("Send your push token in the $PendingTokenHeader header.")
        val sub = services.subscriptions.findByToken(token)
            ?: throw ApiError.unauthorized("This subscription is unknown.")
        if (!services.testPushLimiter.tryAcquire(token)) {
            call.response.headers.append(HttpHeaders.RetryAfter, services.testPushLimiter.retryAfterSeconds(token).toString())
            throw ApiError.tooManyRequests("One test notification a minute, please.")
        }
        if (!services.pushEndpointAllowed(sub.endpoint)) {
            // Stored before the push-service allowlist: dropped, as the scheduler would.
            services.subscriptions.removeByToken(sub.token)
            throw ApiError.unauthorized("This subscription is unknown.")
        }
        val event = QueuedEvent(
            id = newId("x"),
            kind = "test",
            title = "SuperAwesomeMagicalWeather: it works",
            body = "Notifications from this server reach this browser.",
            url = placeLink(sub.place),
            time = Instant.now().toString(),
            threadId = "samw-test",
        )
        services.subscriptions.appendEvents(sub.token, listOf(event), emptyList())
        when (pokeSubscription(services, services.vapid, sub)) {
            PokeResult.SENT -> call.respond(HttpStatusCode.Accepted)
            PokeResult.GONE -> throw ApiError.unauthorized("The browser's push service no longer knows this subscription.")
            PokeResult.FAILED -> throw ApiError.upstream("The browser's push service didn't take the notification; try again later.")
        }
    }

    get("/api/notify/pending") {
        val token = call.request.headers[PendingTokenHeader]?.trim()?.takeIf { TOKEN_SHAPE.matches(it) }
            ?: throw ApiError.unauthorized("Send your push token in the $PendingTokenHeader header.")
        // pending() answers null only for unknown tokens; it marks what it returns as read.
        val items = services.subscriptions.pending(token, java.time.Instant.now())
            ?: throw ApiError.unauthorized("This subscription is unknown.")
        call.respond(PendingItems(items.map { PendingItem(it.id, it.kind, it.title, it.body, it.url, it.time, it.threadId) }))
    }
}

/** The header the service worker authenticates pending reads with (contract: X-SAMW-Push-Token). */
const val PendingTokenHeader = "X-SAMW-Push-Token"
private val TOKEN_SHAPE = Regex("^[0-9a-f]{32}$") // the 128-bit hex token subscribe hands out
private const val MAX_SUBSCRIBE_BODY = 4_096
private const val MAX_LABEL = 200

@Serializable data class VapidPublicKey(val publicKey: String)
@Serializable data class PushToken(val token: String)
@Serializable data class PendingItems(val items: List<PendingItem>)

/** The contract's pending item shape: the queue's fields, minus the internal read flag. */
@Serializable
data class PendingItem(
    val id: String,
    val kind: String,
    val title: String,
    val body: String,
    val url: String,
    val time: String,
    val threadId: String?,
)

/** Read a body the contract caps at 4 KB: refuse on the header when present, on the text always. */
private suspend fun ApplicationCall.limitedText(cap: Int): String {
    val declared = request.headers[HttpHeaders.ContentLength]?.toLongOrNull()
    if (declared != null && declared > cap) throw ApiError.badRequest("This request body must stay under 4 KB.")
    val text = receiveText()
    if (text.toByteArray().size > cap) throw ApiError.badRequest("This request body must stay under 4 KB.")
    return text
}

private fun smallJsonBody(raw: String): kotlinx.serialization.json.JsonObject =
    runCatching { LenientJson.parseToJsonElement(raw).asObj() }.getOrNull()
        ?: throw ApiError.badRequest("The subscription body must be a JSON object.")

private fun requirePushServiceEndpoint(endpoint: String) {
    if (endpoint.length > 2_048) throw ApiError.badRequest("The push endpoint is too long.")
    if (!PushEndpoints.isAllowed(endpoint)) {
        throw ApiError.badRequest("The push endpoint must be an https URL on a browser push service.")
    }
}

/** Key material must be base64url decoding to exactly [bytes] raw bytes (contract). */
private fun requireRawKey(value: String, bytes: Int, label: String) {
    if (value.isEmpty() || value.length > 256 || !BASE64URL.matches(value)) {
        throw ApiError.badRequest("$label must be unpadded base64url.")
    }
    val decoded = runCatching { java.util.Base64.getUrlDecoder().decode(value) }.getOrNull()
        ?: throw ApiError.badRequest("$label must be base64url.")
    if (decoded.size != bytes) throw ApiError.badRequest("$label must decode to $bytes bytes.")
}

private val BASE64URL = Regex("^[A-Za-z0-9_-]{1,255}={0,2}$")
