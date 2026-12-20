package com.weather.server

import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.HttpRequestTimeoutException
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import kotlinx.coroutines.delay
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap

/** Thrown with the upstream's status so callers can react to, say, weather.gov's 404. */
class HttpStatusException(val code: Int, val source: String) : Exception("$source answered HTTP $code")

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

    private suspend fun request(methodName: String, url: String, body: String?, accept: String?, headers: Map<String, String>): JsonElement {
        var attempt = 0
        while (true) {
            val response = try {
                http.request(url) {
                    method = HttpMethod(methodName)
                    header("User-Agent", USER_AGENT)
                    accept?.let { header("Accept", it) }
                    headers.forEach { (name, value) -> header(name, value) }
                    body?.let {
                        contentType(ContentType.Application.Json)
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
                // weather.gov's sporadic 5xx: one quick retry, exactly like the mobile client.
                code >= 500 && attempt == 0 -> {
                    attempt++
                    delay(RETRY_DELAY_MS)
                }
                else -> throw ApiError.upstream("The weather service could not be reached.")
            }
        }
    }

    override fun close() = http.close()

    companion object {
        /** NWS-recommended User-Agent form: product/version (contact). */
        val USER_AGENT = "SuperAwesomeMagicalWeather/${Services.version} (https://github.com/603Madison/SuperAwesomeMagicalWeather)"
        const val NWS_ACCEPT = "application/geo+json"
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
 */
class TtlCache(private val now: () -> Long = System::currentTimeMillis) {
    private class Entry(val value: Any, val expiresAt: Long)

    private val map = ConcurrentHashMap<String, Entry>()

    /** Returns the cached value for [key], or loads it once and caches it for [ttlMillis].
     *  If the load fails and a not-too-old expired value exists, that is served instead —
     *  weather.gov's slowness or transient 5xx should not turn into a user-facing error when
     *  we had good data minutes ago (the mobile app likewise keeps showing its last snapshot).
     *  A never-cached key still surfaces the failure. Upstream 4xx answers are cacheable too:
     *  NWS 404s on gridpoint/observation URLs are known to flicker. */
    suspend fun <T : Any> getOrLoad(key: String, ttlMillis: Long, load: suspend () -> T): T {
        peek<T>(key)?.let { return it }
        val value = try {
            load()
        } catch (e: Exception) {
            staleWithin<T>(key, STALE_MAX_MILLIS)?.let { return it }
            throw e
        }
        if (map.size > SWEEP_AT) sweep()
        map[key] = Entry(value, now() + ttlMillis)
        return value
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
            map.remove(key, entry) // fully retired: bounded, peek no longer evicts so this must
            return null
        }
        return entry.value as T
    }

    /** Store a value directly: how the tests drive cached routes without touching the network. */
    fun put(key: String, value: Any, ttlMillis: Long) {
        map[key] = Entry(value, now() + ttlMillis)
    }

    /** Drops expired entries; the cache is bounded only by distinct places people look up. */
    fun sweep() {
        val t = now()
        map.entries.removeAll { it.value.expiresAt <= t }
    }

    val size: Int get() = map.size

    private companion object {
        const val SWEEP_AT = 20_000
        /** How long past expiry an upstream failure may still be answered from the cache. */
        const val STALE_MAX_MILLIS = 24L * 3_600_000
    }
}
