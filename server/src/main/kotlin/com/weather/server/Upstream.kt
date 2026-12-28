package com.weather.server

import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.HttpRequestTimeoutException
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsChannel
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.charset
import io.ktor.http.contentType
import io.ktor.utils.io.readAvailable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap

/** Thrown with the upstream's status so callers can react to, say, weather.gov's 404. */
class HttpStatusException(val code: Int, val source: String) : Exception("$source answered HTTP $code")

/** A raw (non-JSON) upstream answer: status, capped body, and the parsed Last-Modified header. */
class RawResponse(val code: Int, val body: String, val lastModified: java.time.Instant?)

/**
 * The one HTTP client for every upstream call, mirroring the mobile core's nws/NwsClient.kt:
 * the app-identifying User-Agent NWS asks for, and one 1.5 s retry on 5xx — weather.gov
 * returns sporadic 5xx under load and a quick retry usually succeeds.
 */
class Upstream(private val timeoutMs: Long) : AutoCloseable {
    private val http = HttpClient(CIO) {
        install(HttpTimeout) {
            requestTimeoutMillis = timeoutMs
            connectTimeoutMillis = timeoutMs
        }
        expectSuccess = false
    }

    suspend fun getJson(
        url: String,
        accept: String? = null,
        headers: Map<String, String> = emptyMap(),
    ): JsonElement = request("GET", url, null, accept, headers)

    suspend fun postJson(
        url: String,
        body: String,
        accept: String? = null,
        headers: Map<String, String> = emptyMap(),
    ): JsonElement = request("POST", url, body, accept, headers)

    /**
     * Fetch a plain-text document (the WeeWX station's JSON/clientraw.txt/realtime.txt).
     * The body is capped at [maxBytes] — a misconfigured URL pointing at some giant page must
     * not balloon the heap — and any status is returned for the caller to interpret, since
     * 401/403/404 are meaningful answers for a home station, not transport failures.
     */
    suspend fun getText(
        url: String,
        accept: String? = null,
        headers: Map<String, String> = emptyMap(),
        maxBytes: Long = MAX_TEXT_BYTES,
    ): RawResponse {
        val response = exchange("GET", url, null, accept, headers, retryOn5xx = false)
        val code = response.status.value
        // Error pages are noise: only a success has a body worth reading (the mobile client
        // likewise treats non-2xx as "the station said no" and falls back to NWS).
        val text = if (code in 200..299) readCapped(response, maxBytes) else ""
        return RawResponse(code, text, lastModifiedOf(response))
    }

    /**
     * A POST whose only interesting part is the status: the Web Push poke (docs/server-api.md).
     * Never parses the body; 4xx and 5xx are returned, transport failures still throw.
     */
    suspend fun postForStatus(url: String, body: String, headers: Map<String, String> = emptyMap()): Int {
        val response = exchange("POST", url, body, null, headers, retryOn5xx = false)
        runCatching { readCapped(response, 16L * 1024) } // drain so the connection is reusable; the reply body is noise
        return response.status.value
    }

    private suspend fun exchange(
        methodName: String,
        url: String,
        body: String?,
        accept: String?,
        headers: Map<String, String>,
        retryOn5xx: Boolean,
    ): io.ktor.client.statement.HttpResponse {
        var attempt = 0
        while (true) {
            val response = try {
                http.request(url) {
                    method = HttpMethod(methodName)
                    header("User-Agent", USER_AGENT)
                    accept?.let { header("Accept", it) }
                    headers.forEach { (name, value) -> header(name, value) }
                    body?.let {
                        if (it.isNotEmpty()) contentType(ContentType.Application.Json)
                        setBody(it)
                    }
                }
            } catch (e: ApiError) {
                throw e
            } catch (e: Exception) {
                if (e is HttpRequestTimeoutException || e is InterruptedIOException || e.cause is InterruptedIOException) {
                    throw ApiError.upstreamTimeout("The weather service took too long to answer.")
                }
                throw e
            }
            if (retryOn5xx && attempt == 0 && response.status.value >= 500) {
                // weather.gov's sporadic 5xx: one quick retry, exactly like the mobile client.
                attempt++
                delay(RETRY_DELAY_MS)
            } else {
                return response
            }
        }
    }

    private suspend fun request(methodName: String, url: String, body: String?, accept: String?, headers: Map<String, String>): JsonElement {
        val response = exchange(methodName, url, body, accept, headers, retryOn5xx = true)
        val code = response.status.value
        when {
            code in 200..299 -> return try {
                LenientJson.parseToJsonElement(response.bodyAsText())
            } catch (e: kotlinx.serialization.SerializationException) {
                // 200 with HTML/JSON error bodies happens when upstreams are unhappy.
                throw ApiError.upstream("The weather service sent an unreadable answer.")
            }
            // A 4xx is the upstream's answer (404 = outside coverage), not a failure of ours:
            // hand the code to the caller to turn into the contract's error.
            code in 400..499 -> throw HttpStatusException(code, "upstream")
            code >= 500 -> throw ApiError.upstream("The weather service could not be reached.")
            else -> throw ApiError.upstream("The weather service sent an unexpected answer.")
        }
    }

    /**
     * A body capped at [maxBytes]: Ktor's own `bodyAsText` has no limit in this version, so the
     * guard lives here (mobile caps the station fetch at 512 KB — a misconfigured URL must not
     * balloon the heap). The charset comes from Content-Type, UTF-8 otherwise, like bodyAsText.
     */
    private suspend fun readCapped(response: io.ktor.client.statement.HttpResponse, maxBytes: Long): String {
        val channel = response.bodyAsChannel()
        val bytes = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        var total = 0L
        while (true) {
            val read = channel.readAvailable(buffer)
            if (read <= 0) break
            bytes.write(buffer, 0, read)
            total += read
            if (total > maxBytes) throw ApiError.upstream("The weather station sent a response that was too large.")
        }
        val charset = runCatching { response.contentType()?.charset() }.getOrNull() ?: Charsets.UTF_8
        return String(bytes.toByteArray(), charset)
    }

    /** The HTTP-date from a Last-Modified header (clientraw.txt's only usable timestamp, mobile parity). */
    private fun lastModifiedOf(response: io.ktor.client.statement.HttpResponse): java.time.Instant? =
        response.headers[io.ktor.http.HttpHeaders.LastModified]?.let { header ->
            runCatching { java.time.OffsetDateTime.parse(header, java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME).toInstant() }.getOrNull()
        }

    override fun close() = http.close()

    companion object {
        /** NWS-recommended User-Agent form: product/version (contact). */
        val USER_AGENT = "SuperAwesomeMagicalWeather/${Services.version} (https://github.com/603Madison/SuperAwesomeMagicalWeather)"
        const val NWS_ACCEPT = "application/geo+json"
        /** The mobile WeeWX client's 512 KB response cap (core/.../weewx/WeeWxClient.kt). */
        const val MAX_TEXT_BYTES = 512L * 1024
        private const val RETRY_DELAY_MS = 1_500L
    }
}

val LenientJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
}

/**
 * The in-RAM TTL cache, keyed by strings (rounded lat/lon, like GeoPoint.nwsKey()): the
 * server-side mirror of the mobile app's refresh throttles. Nothing about visitors is kept
 * anywhere else — restart the container and it's all rebuilt from the upstreams.
 *
 * Concurrent misses on one key share a single load (the first caller loads, the rest wait for its
 * answer), so a burst of visitors to a new place costs one upstream call, not one each. The map
 * is bounded at [maxEntries]: expired entries go first, then the oldest-stored ones.
 */
class TtlCache(
    private val maxEntries: Int = MAX_ENTRIES,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private class Entry(val value: Any, val expiresAt: Long, val storedAt: Long)

    private val map = ConcurrentHashMap<String, Entry>()
    private val inFlight = ConcurrentHashMap<String, CompletableDeferred<Any>>()
    private val evictLock = Any()

    /** Returns the cached value for [key], or loads it once and caches it for [ttlMillis].
     *  If the load fails and a not-too-old expired value exists, that is served instead —
     *  weather.gov's slowness or transient 5xx should not turn into a user-facing error when
     *  we had good data minutes ago (the mobile app likewise keeps showing its last snapshot).
     *  A never-cached key still surfaces the failure. Upstream 4xx answers are cacheable too:
     *  NWS 404s on gridpoint/observation URLs are known to flicker. */
    suspend fun <T : Any> getOrLoad(key: String, ttlMillis: Long, load: suspend () -> T): T =
        getOrLoad(key, { _: T -> ttlMillis }, STALE_MAX_MILLIS, load)

    /** As above, with the lifetime chosen from the loaded value and a per-key stale limit. */
    suspend fun <T : Any> getOrLoad(key: String, ttlFor: (T) -> Long, staleMaxMillis: Long, load: suspend () -> T): T {
        while (true) {
            peek<T>(key)?.let { return it }
            val mine = CompletableDeferred<Any>()
            val running = inFlight.putIfAbsent(key, mine)
            if (running != null) {
                try {
                    @Suppress("UNCHECKED_CAST")
                    return running.await() as T
                } catch (e: CancellationException) {
                    // The loader's caller went away (a closed tab): if we're still wanted, load ourselves.
                    currentCoroutineContext().ensureActive()
                    continue
                }
            }
            try {
                // A load may have finished between our peek and claiming the key.
                peek<T>(key)?.let { mine.complete(it); return it }
                val value = try {
                    load()
                } catch (e: CancellationException) {
                    mine.cancel(e)
                    throw e
                } catch (e: Exception) {
                    val stale = staleWithin<T>(key, staleMaxMillis)
                    if (stale != null) {
                        mine.complete(stale)
                        return stale
                    }
                    mine.completeExceptionally(e)
                    throw e
                }
                put(key, value, ttlFor(value))
                mine.complete(value)
                return value
            } finally {
                if (!mine.isCompleted) mine.cancel()
                inFlight.remove(key, mine)
            }
        }
    }

    fun <T : Any> peek(key: String): T? {
        val entry = map[key] ?: return null
        if (entry.expiresAt <= now()) {
            // Lazy eviction: an expired entry costs a map hit, a background sweeper a thread.
            // The entry stays readable as stale until it drops out of the sweep below.
            return null
        }
        @Suppress("UNCHECKED_CAST")
        return entry.value as T
    }

    /** Expired values no older than [maxAgeMillis] past expiry (measured from their expiry). */
    @Suppress("UNCHECKED_CAST")
    fun <T : Any> staleWithin(key: String, maxAgeMillis: Long): T? {
        val entry = map[key] ?: return null
        val agePastExpiry = now() - entry.expiresAt
        if (agePastExpiry > maxAgeMillis) {
            if (agePastExpiry > STALE_MAX_MILLIS) map.remove(key, entry) // fully retired
            return null
        }
        return entry.value as T
    }

    /** Store a value directly (also how the tests drive cached routes without the network). */
    fun put(key: String, value: Any, ttlMillis: Long) {
        val t = now()
        if (map.size >= maxEntries && !map.containsKey(key)) makeRoom()
        map[key] = Entry(value, t + ttlMillis, t)
    }

    /** Drops expired entries. */
    fun sweep() {
        val t = now()
        map.entries.removeAll { it.value.expiresAt <= t }
    }

    /** Expired entries first; if the cache is still full, the oldest-stored tenth goes too. */
    private fun makeRoom(): Unit = synchronized(evictLock) {
        if (map.size < maxEntries) return
        sweep()
        if (map.size < maxEntries * 9 / 10) return
        val target = maxEntries * 9 / 10
        map.entries.sortedBy { it.value.storedAt }
            .take((map.size - target).coerceAtLeast(1))
            .forEach { map.remove(it.key, it.value) }
    }

    val size: Int get() = map.size

    private companion object {
        const val MAX_ENTRIES = 20_000
        /** How long past expiry an upstream failure may still be answered from the cache. */
        const val STALE_MAX_MILLIS = 24L * 3_600_000
    }
}
