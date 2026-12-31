package com.weather.server

import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.slf4j.LoggerFactory
import kotlin.system.exitProcess

/**
 * Entry point: `samw-server [serve | version]`. Everything else is configured by environment
 * variables (ServerConfig, docs/server-api.md).
 */
fun main(args: Array<String>) {
    val config = ServerConfig.fromEnvironment()
    when (args.firstOrNull()) {
        null, "serve" -> serve(config)
        "version", "--version" -> println(Services.version)
        else -> {
            System.err.println("Usage: samw-server [serve | version]")
            exitProcess(2)
        }
    }
}

private fun serve(config: ServerConfig) {
    val log = LoggerFactory.getLogger("samw")
    val services = Services(config)
    log.info(
        "SuperAwesomeMagicalWeather server {} listening on {}:{}, data dir {}{}",
        Services.version,
        config.host,
        config.port,
        config.dataDir.absolutePath,
        config.publicUrl?.let { ", public at $it" } ?: "",
    )
    log.info(
        "Optional keys: {} OpenWeatherMap, {} AirNow, {} Google Pollen (sources footer via /api/meta)",
        if (config.owmKey != null) "have" else "no",
        if (config.airNowKey != null) "have" else "no",
        if (config.pollenKey != null) "have" else "no",
    )
    // The one stored exception (docs/server-api.md): push subscriptions and the VAPID identity,
    // both under the data dir, both wipeable by deleting the file.
    log.info(
        "Web push enabled; WeeWX: {}",
        config.weewxUrl?.let { "station at $it (auth ${config.weewxAuth}, max age ${config.weewxMaxAgeMin} min, label \"${config.weewxName}\")" }
            ?: "not configured",
    )
    if (config.weewxUrl != null && (config.weewxLat == null || config.weewxLon == null)) {
        log.warn("SAMW_WEEWX_URL is set but SAMW_WEEWX_LAT/SAMW_WEEWX_LON are not: the station won't be used until its location is set")
    } else if (config.weewxUrl != null) {
        log.info("WeeWX station serves places within {} km of {},{}", config.weewxRadiusKm, config.weewxLat, config.weewxLon)
    }
    // Background services ride the application scope: one daemon coroutine, cancelled at shutdown,
    // exactly how the container's own lifecycle bounds them.
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    PushScheduler(services).start(scope)
    val server = embeddedServer(Netty, port = config.port, host = config.host) { module(services) }
    Runtime.getRuntime().addShutdownHook(Thread { server.stop(1_000, 5_000); scope.cancel(); services.close() })
    server.start(wait = true)
}
