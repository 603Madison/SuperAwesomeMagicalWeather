package com.weather.server

import java.io.File

/** Start-up settings, from environment variables (docs/server-api.md). */
data class ServerConfig(
    /**
     * Mount point for anything the server might one day keep (compose.yaml maps ./data here).
     * Nothing is written today: the server keeps no state about its visitors, only in-RAM caches.
     */
    val dataDir: File,
    val host: String = "0.0.0.0",
    val port: Int = 8080,
    /** Trust X-Forwarded-* headers from a reverse proxy in front of the server. */
    val trustProxy: Boolean = false,
    /** The address people use, shown in the start-up log only (the app is same-origin). */
    val publicUrl: String? = null,
    /** OpenWeatherMap key: the fallback source outside NWS coverage (mobile parity). */
    val owmKey: String? = null,
    /** EPA AirNow key: preferred over Open-Meteo's CAMS model for air quality. */
    val airNowKey: String? = null,
    /** Google Pollen key: the pollen card; without it /api/pollen answers available:false. */
    val pollenKey: String? = null,
    /** Per-upstream-call timeout; weather.gov sometimes sits on a request for minutes. */
    val upstreamTimeoutMs: Long = 10_000,
) {
    companion object {
        fun fromEnvironment(env: Map<String, String> = System.getenv()): ServerConfig = ServerConfig(
            dataDir = File(env["SAMW_DATA_DIR"]?.ifBlank { null } ?: "/data"),
            host = env["SAMW_HOST"]?.ifBlank { null } ?: "0.0.0.0",
            port = env["SAMW_PORT"]?.toIntOrNull()?.takeIf { it in 1..65_535 } ?: 8_080,
            trustProxy = env["SAMW_TRUST_PROXY"]?.lowercase() in setOf("1", "true", "yes"),
            publicUrl = env["SAMW_PUBLIC_URL"]?.trim()?.trimEnd('/')?.takeIf { it.isNotBlank() },
            owmKey = env["SAMW_OWM_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            airNowKey = env["SAMW_AIRNOW_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            pollenKey = env["SAMW_POLLEN_KEY"]?.trim()?.takeIf { it.isNotBlank() },
            upstreamTimeoutMs = env["SAMW_UPSTREAM_TIMEOUT_MS"]?.toLongOrNull()?.coerceIn(1_000, 60_000) ?: 10_000,
        )
    }
}
