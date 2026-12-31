package com.weather.server

import io.ktor.server.application.ApplicationCall
import io.ktor.server.plugins.origin
import java.net.InetAddress
import java.util.concurrent.ConcurrentHashMap

/**
 * A per-client token bucket, in RAM only (nothing about visitors is persisted): each key starts
 * with [capacity] tokens and regains [perMinute] a minute, up to [capacity]. A [perMinute] of 0
 * or less turns the limiter off. The key map is bounded: when it reaches [maxKeys], buckets that
 * have refilled completely are forgotten (they're indistinguishable from new ones), and if that
 * frees nothing the oldest-touched tenth goes.
 */
class RateLimiter(
    private val capacity: Double,
    private val perMinute: Double,
    private val now: () -> Long = System::currentTimeMillis,
    private val maxKeys: Int = 50_000,
) {
    private class Bucket(var tokens: Double, var updatedAt: Long)

    private val buckets = ConcurrentHashMap<String, Bucket>()
    private val refillPerMs = perMinute / 60_000.0

    val enabled: Boolean get() = perMinute > 0 && capacity >= 1

    /** Takes one token for [key]; false when it has none left. */
    fun tryAcquire(key: String): Boolean {
        if (!enabled) return true
        val t = now()
        if (buckets.size >= maxKeys && !buckets.containsKey(key)) prune(t)
        val bucket = buckets.computeIfAbsent(key) { Bucket(capacity, t) }
        synchronized(bucket) {
            refill(bucket, t)
            if (bucket.tokens < 1.0) return false
            bucket.tokens -= 1.0
            return true
        }
    }

    /** Whole seconds until [key] has a token again (at least 1): the Retry-After header. */
    fun retryAfterSeconds(key: String): Long {
        val bucket = buckets[key] ?: return 1
        val missing = synchronized(bucket) { (1.0 - bucket.tokens).coerceAtLeast(0.0) }
        return ((missing / refillPerMs) / 1000.0).toLong().coerceAtLeast(1)
    }

    val size: Int get() = buckets.size

    private fun refill(bucket: Bucket, t: Long) {
        val elapsed = (t - bucket.updatedAt).coerceAtLeast(0)
        bucket.tokens = (bucket.tokens + elapsed * refillPerMs).coerceAtMost(capacity)
        bucket.updatedAt = t
    }

    private fun prune(t: Long): Unit = synchronized(this) {
        if (buckets.size < maxKeys) return
        val fullAfterMs = if (refillPerMs > 0) (capacity / refillPerMs).toLong() else Long.MAX_VALUE
        buckets.entries.removeIf { t - it.value.updatedAt >= fullAfterMs }
        if (buckets.size >= maxKeys) {
            buckets.entries.sortedBy { it.value.updatedAt }.take(maxKeys / 10).forEach { buckets.remove(it.key, it.value) }
        }
    }

    companion object {
        fun perMinute(perMinute: Int, now: () -> Long = System::currentTimeMillis) =
            RateLimiter(perMinute.toDouble(), perMinute.toDouble(), now)

        /** [perHour] tokens an hour, with a burst of the same size. */
        fun perHour(perHour: Int, now: () -> Long = System::currentTimeMillis) =
            RateLimiter(perHour.toDouble(), perHour / 60.0, now)
    }
}

/**
 * The client a limit applies to. Behind a trusted proxy (SAMW_TRUST_PROXY, which installs
 * XForwardedHeaders reading the address the proxy itself appended) that's the forwarded client;
 * otherwise the TCP peer — a forged X-Forwarded-For counts for nothing. IPv6 addresses are keyed
 * by their /64, which one household (or one attacker) usually holds whole.
 */
fun clientKey(call: ApplicationCall): String = clientKeyOf(call.request.origin.remoteAddress)

internal fun clientKeyOf(address: String): String {
    val trimmed = address.trim().removePrefix("[").removeSuffix("]")
    if (':' !in trimmed) return trimmed
    // Only parse literals (InetAddress would resolve a name otherwise).
    if (!IPV6_LITERAL.matches(trimmed)) return trimmed
    val bytes = runCatching { InetAddress.getByName(trimmed.substringBefore('%')).address }.getOrNull() ?: return trimmed
    if (bytes.size != 16) return InetAddress.getByAddress(bytes).hostAddress
    return bytes.take(8).chunked(2).joinToString(":") { (hi, lo) -> "%x".format(((hi.toInt() and 0xFF) shl 8) or (lo.toInt() and 0xFF)) } + "::/64"
}

private val IPV6_LITERAL = Regex("^[0-9A-Fa-f:.]+(%[A-Za-z0-9_.-]+)?$")
