package com.weather.server

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * The cache's stale-on-error contract (Upstream.kt): an expired value still answers while the
 * upstream is failing — weather.gov's flickers should never reach the browser as an error when
 * good data exists — and stops answering after a day, so an outage can't serve ever-older data.
 */
class StaleCacheTest {

    @Test
    fun expiredValueAnswersWhenTheLoadFails(): Unit = runBlocking {
        var clock = 1_000L
        val cache = TtlCache { clock }
        cache.put("k", "fresh", 100)
        clock += 200 // expired
        val served = cache.getOrLoad<String>("k", 100) { throw ApiError.upstreamTimeout("slow") }
        assertEquals("fresh", served)
        // Within the stale window the entry keeps answering, and a later success replaces it.
        clock += 60_000
        assertEquals("fresh", cache.getOrLoad<String>("k", 100) { throw ApiError.upstream("down") })
        assertEquals("newer", cache.getOrLoad("k", 100) { "newer" })
    }

    @Test
    fun aDayPastExpiryTheFailurePropagatesAndTheEntryRetires(): Unit = runBlocking {
        var clock = 0L
        val cache = TtlCache { clock }
        cache.put("k", "old", 1_000)
        clock = 1_000 + 24L * 3_600_000 + 1
        assertThrows(ApiError::class.java) {
            runBlocking { cache.getOrLoad<String>("k", 1_000) { throw ApiError.upstream("down") } }
        }
        assertNull(cache.staleWithin<Any>("k", 24L * 3_600_000))
    }

    @Test
    fun neverCachedKeysStillSurfaceTheFailure(): Unit = runBlocking {
        val cache = TtlCache()
        assertThrows(ApiError::class.java) {
            runBlocking { cache.getOrLoad<String>("absent", 1_000) { throw ApiError.upstream("down") } }
        }
    }
}
