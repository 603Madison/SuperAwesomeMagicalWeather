package com.weather.server

import java.io.File

/** Start-up settings, from environment variables (docs/server-api.md). */
data class ServerConfig(
    /**
     * Mount point for the server's state: the VAPID key pair and push subscriptions
     * (docs/server-api.md's "one stored exception"). Everything else stays in RAM.
     */
    val dataDir: File,
    val host: String = "0.0.0.0",
    val port: Int = 8080,
    /**
     * Trust X-Forwarded-* headers from a reverse proxy in front of the server: the client address
     * (rate limits) and scheme (HSTS) then come from the entry the proxy appended. Leave it off
     * when the server is reachable directly, or anyone could pick their own address.
     */
    val trustProxy: Boolean = false,
    /** The address people use, shown in the start-up log only (the app is same-origin). */
    val publicUrl: String? = null,
    /** OpenWeatherMap key: the fallback source outside NWS coverage (mobile parity). */
    val owmKey: String? = null,
    /** EPA AirNow key: preferred over Open-Meteo's CAMS model for air quality. */
    val airNowKey: String? = null,
    /** Google Pollen key: the pollen card; without it /api/pollen answers available:false. */
    val pollenKey: String? = null,
    /** WeeWX station URL: preferred current-conditions source (mobile parity). */
    val weewxUrl: String? = null,
    /**
     * Where the station is. Its readings stand in for current conditions only within
     * [weewxRadiusKm] of this point (the mobile app's rule); without a location the station is
     * never used, since the server can't tell which places it describes.
     */
    val weewxLat: Double? = null,
    val weewxLon: Double? = null,
    /** The mobile app's default coverage radius (core WeeWxStation.DEFAULT_RADIUS_KM). */
    val weewxRadiusKm: Double = 8.0,
    /** `none` | `basic` | `bearer` | `header` — the same modes as the mobile client. */
    val weewxAuth: String = "none",
    /** Username for `basic` auth (with [weewxSecret] as the password). */
    val weewxUser: String? = null,
    /** Password / bearer token / custom header value, per [weewxAuth]. */
    val weewxSecret: String? = null,
    /** Header name for `header` auth (reverse-proxy API keys). */
    val weewxHeader: String? = null,
    /** Station label shown in the source badge and footer. */
    val weewxName: String = "My WeeWX station",
    /** Freshness limit before the station is ignored, like the mobile check. */
    val weewxMaxAgeMin: Int = 30,
    /** Per-upstream-call timeout; weather.gov sometimes sits on a request for minutes. */
    val upstreamTimeoutMs: Long = 10_000,
    /** API requests (paths under /api/) per client per minute (also the burst); 0 turns rate limiting off. */
    val rateLimitPerMin: Int = 300,
    /** /api/field requests per client per minute, on top of the general limit (radar overlays). */
    val fieldRateLimitPerMin: Int = 60,
    /** /api/pollen requests per client per hour (each new place costs a billed Google lookup). */
    val pollenRateLimitPerHour: Int = 30,
    /** POST /api/notify/subscribe per client per hour. */
    val subscribeRateLimitPerHour: Int = 30,
    /** The most push subscriptions the server keeps; new ones are refused past it. */
    val maxSubscriptions: Int = 500,
    /**
     * The VAPID `sub` contact claim (RFC 8292): a `mailto:` or `https:` URL. Apple's push service
     * rejects unroutable ones such as `mailto:…@localhost`.
     */
    val vapidSubject: String = DEFAULT_VAPID_SUBJECT,
) {
    companion object {
        const val DEFAULT_VAPID_SUBJECT = "https://github.com/603Madison/SuperAwesomeMagicalWeather"
        private val WEEWX_AUTH_MODES = setOf("none", "basic", "bearer", "header")

        fun fromEnvironment(env: Map<String, String> = System.getenv()): ServerConfig = ServerConfig(
            dataDir = File(env["SAMW_DATA_DIR"]?.ifBlank { null } ?: "/data"),
            host = env["SAMW_HOST"]?.ifBlank { null } ?: "0.0.0.0",
            port = env["SAMW_PORT"]?.toIntOrNull()?.takeIf { it in 1..65_535 } ?: 8_080,
            trustProxy = env["SAMW_TRUST_PROXY"]?.lowercase() in setOf("1", "true", "yes"),
            publicUrl = env["SAMW_PUBLIC_URL"]?.trim()?.trimEnd('/')?.takeIf { it.isNotBlank() },
            owmKey = env["SAMW_OWM_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            airNowKey = env["SAMW_AIRNOW_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            pollenKey = env["SAMW_POLLEN_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            weewxUrl = env["SAMW_WEEWX_URL"]?.trim()?.takeIf { it.isNotBlank() },
            // An unknown mode falls back to `none` rather than guessing (contract default).
            weewxAuth = env["SAMW_WEEWX_AUTH"]?.trim()?.lowercase()?.takeIf { it in WEEWX_AUTH_MODES } ?: "none",
            weewxUser = env["SAMW_WEEWX_USER"]?.trim()?.takeIf { it.isNotBlank() },
            weewxSecret = env["SAMW_WEEWX_SECRET"]?.trim()?.takeIf { it.isNotBlank() },
            weewxHeader = env["SAMW_WEEWX_HEADER"]?.trim()?.takeIf { it.isNotBlank() },
            weewxName = env["SAMW_WEEWX_NAME"]?.trim()?.takeIf { it.isNotBlank() } ?: "My WeeWX station",
            weewxMaxAgeMin = env["SAMW_WEEWX_MAX_AGE_MIN"]?.toIntOrNull()?.coerceIn(1, 24 * 60) ?: 30,
            upstreamTimeoutMs = env["SAMW_UPSTREAM_TIMEOUT_MS"]?.toLongOrNull()?.coerceIn(1_000, 60_000) ?: 10_000,
            weewxLat = env["SAMW_WEEWX_LAT"]?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it in -90.0..90.0 },
            weewxLon = env["SAMW_WEEWX_LON"]?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it in -180.0..180.0 },
            weewxRadiusKm = env["SAMW_WEEWX_RADIUS_KM"]?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() }?.coerceIn(0.5, 100.0) ?: 8.0,
            rateLimitPerMin = env["SAMW_RATE_LIMIT_PER_MIN"]?.trim()?.toIntOrNull()?.coerceIn(0, 100_000) ?: 300,
            fieldRateLimitPerMin = env["SAMW_FIELD_RATE_LIMIT_PER_MIN"]?.trim()?.toIntOrNull()?.coerceIn(0, 100_000) ?: 60,
            pollenRateLimitPerHour = env["SAMW_POLLEN_RATE_LIMIT_PER_HOUR"]?.trim()?.toIntOrNull()?.coerceIn(0, 100_000) ?: 30,
            subscribeRateLimitPerHour = env["SAMW_SUBSCRIBE_RATE_LIMIT_PER_HOUR"]?.trim()?.toIntOrNull()?.coerceIn(0, 100_000) ?: 30,
            maxSubscriptions = env["SAMW_MAX_SUBSCRIPTIONS"]?.trim()?.toIntOrNull()?.coerceIn(1, 100_000) ?: 500,
            vapidSubject = env["SAMW_VAPID_SUBJECT"]?.trim()?.takeIf { isValidVapidSubject(it) } ?: DEFAULT_VAPID_SUBJECT,
        )

        /** RFC 8292: a mailto: with an address, or an https: URL with a host. */
        fun isValidVapidSubject(s: String): Boolean {
            if (s.length > 256 || s.any { it.isWhitespace() || it == '"' || it == '\\' }) return false
            return when {
                s.startsWith("mailto:") -> Regex("^mailto:[^@]+@[^@.]+\\.[^@]+$").matches(s)
                s.startsWith("https://") -> runCatching { java.net.URI(s).host }.getOrNull()?.contains('.') == true
                else -> false
            }
        }
    }
}
