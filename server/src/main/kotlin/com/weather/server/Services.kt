package com.weather.server

import java.util.Properties

/** Everything the server is made of, built once at start-up: config, the upstream client, the caches. */
class Services(
    val config: ServerConfig,
    /** Where push pokes may go ([PushEndpoints]); tests widen it to reach a local stand-in. */
    val pushEndpointAllowed: (String) -> Boolean = PushEndpoints::isAllowed,
) : AutoCloseable {
    val upstream = Upstream(config.upstreamTimeoutMs)

    /** All server-side caching lives here: nothing about visitors is persisted (docs/server-api.md). */
    val cache = TtlCache()

    val startedAt = System.currentTimeMillis()

    /**
     * The one stored exception (docs/server-api.md "Notifications"): opt-in browser push
     * subscriptions, in $SAMW_DATA_DIR/subscriptions.json. Built lazily so a server nobody ever
     * subscribed to — and every test — writes nothing to disk.
     */
    val subscriptions: Subscriptions by lazy { Subscriptions(config.dataDir, config.maxSubscriptions) }

    /** Per-client request budgets (RateLimit.kt; in RAM only). */
    val apiLimiter = RateLimiter.perMinute(config.rateLimitPerMin)
    val fieldLimiter = RateLimiter(config.fieldRateLimitPerMin * 2.0, config.fieldRateLimitPerMin.toDouble())
    val pollenLimiter = RateLimiter.perHour(config.pollenRateLimitPerHour)
    val subscribeLimiter = RateLimiter.perHour(config.subscribeRateLimitPerHour)
    /** POST /api/notify/test: about one a minute per subscription token. */
    val testPushLimiter = RateLimiter(capacity = 1.0, perMinute = 1.0)

    /** The VAPID identity, generated once into $SAMW_DATA_DIR/vapid.json; lazy like the stores above. */
    val vapid: VapidKeys by lazy { VapidKeys.loadOrCreate(config.dataDir) }

    override fun close() = upstream.close()

    companion object {
        /** One version for the whole project: the Android app's versionName, stamped by processResources. */
        val version: String by lazy {
            runCatching {
                Properties().apply {
                    Services::class.java.getResourceAsStream("/samw-version.properties")?.use(::load)
                }.getProperty("version")
            }.getOrNull()?.takeIf { it.isNotBlank() && !it.startsWith("\$") } ?: "dev"
        }
    }
}

/** Cache lifetimes from the contract, mirroring the mobile app's refresh throttles. */
object CacheTtl {
    const val FORECAST_MS = 10L * 60 * 1000
    const val CURRENT_MS = 10L * 60 * 1000
    const val ALERTS_MS = 5L * 60 * 1000
    /** The IEM backup's answers: short, so weather.gov is asked again soon after it recovers. */
    const val ALERTS_BACKUP_MS = 2L * 60 * 1000
    /** An alert list older than this past expiry is never served: "no alerts" from hours ago is a lie. */
    const val ALERTS_STALE_MAX_MS = 15L * 60 * 1000
    /** Utility outage counts (/api/outages): the maps refresh on their own minutes-scale cadence. */
    const val OUTAGES_MS = 5L * 60 * 1000
    const val NOWCAST_MS = 5L * 60 * 1000
    const val AIR_MS = 30L * 60 * 1000
    const val AURORA_MS = 3L * 60 * 60 * 1000
    const val GEO_MS = 24L * 60 * 60 * 1000

    /** Gridded layer fields (docs/server-api.md /api/field): the model runs change slowly. */
    const val FIELD_MS = 15L * 60 * 1000

    /** Home-lab refresh: WeeWX answers are cached 2 minutes (docs/server-api.md, /api/current). */
    const val WEEWX_MS = 2L * 60 * 1000

    /** Daily-grain data (docs/server-api.md): the contract's stated lifetimes. */
    const val HISTORY_MS = 60L * 60 * 1000
    const val TIDES_MS = 60L * 60 * 1000
    const val RIVERS_MS = 60L * 60 * 1000

    /** Google bills per pollen request; the mobile client refreshes at most every 6 h (PollenPricing). */
    const val POLLEN_MS = 6L * 60 * 60 * 1000

    /** The radar clock: past frames are arithmetic, but the HRRR run now costs one IEM fetch. */
    const val RADAR_MS = 10L * 60 * 1000

    /** Grid metadata for a point barely ever changes (mobile caches it for two weeks). */
    const val POINT_MS = 24L * 60 * 60 * 1000
}
