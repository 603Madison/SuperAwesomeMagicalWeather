package com.weather.server

import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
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
    // The server keeps nothing on disk today; the data dir exists as the container's mount point,
    // and its path in the log tells the operator where caches and state would go if they ever do.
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
    val server = embeddedServer(Netty, port = config.port, host = config.host) { module(services) }
    Runtime.getRuntime().addShutdownHook(Thread { server.stop(1_000, 5_000); services.close() })
    server.start(wait = true)
}
