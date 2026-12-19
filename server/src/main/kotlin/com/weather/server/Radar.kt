package com.weather.server

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

const val IEM_TILE_BASE = "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0"
const val IEM_NEXRAD_LAYER = "nexrad-n0q-900913"

/** IEM's metadata for the newest fully rendered HRRR run (the mobile radar/Radar.kt source). */
const val IEM_HRRR_META_URL = "https://mesonet.agron.iastate.edu/data/gis/images/4326/hrrr/refd_1080.json"

@Serializable
data class RadarFrame(val epochMs: Long, val layer: String, val label: String)

/** The contract's future frames carry `isForecast: true`; the past ones carry nothing extra. */
@Serializable
data class RadarFutureFrame(val epochMs: Long, val layer: String, val label: String, val isForecast: Boolean)

@Serializable
data class RadarBody(val base: String, val frames: List<RadarFrame>, val future: List<RadarFutureFrame>, val maxZoom: Int)

/**
 * IEM's NEXRAD composite clock: tiles are plain slippy PNGs the browser fetches itself, but it
 * needs to be told which layer name holds which scan. Frames run every 5 minutes; IEM names the
 * newest-hour :00 composite `nexrad-n0q-900913` and each other minute tick `-mNNm` (with a
 * trailing m), as the mobile Radar.kt does. The newest frame can lag a few minutes; the client
 * walks back until tiles load (IEM keeps about 24 hours).
 */
object Radar {
    fun frames(now: Instant, count: Int = 24): List<RadarFrame> {
        val latest = now.atOffset(ZoneOffset.UTC).let { it.withSecond(0).withNano(0) }.let { it.withMinute(it.minute / 5 * 5) }
        return (0 until count).map { back ->
            val t = latest.minusMinutes(5L * back)
            RadarFrame(
                epochMs = t.toInstant().toEpochMilli(),
                layer = if (t.minute == 0) IEM_NEXRAD_LAYER else "$IEM_NEXRAD_LAYER-m%02dm".format(Locale.ROOT, t.minute),
                // A UTC hint: the SPA re-formats from epochMs in the place's or browser's zone.
                label = t.format(LABEL),
            )
        }
    }

    /**
     * The model init IEM has fully rendered (refd_1080.json's `model_init_utc`), null when the
     * metadata can't be read or makes no sense — the contract then says `future: []` and the SPA
     * simply loses the forecast tail. `_utc` fields are UTC even when written without an offset,
     * which is why the looser forms (mobile Radar.kt's parseIemTime) resolve against UTC.
     */
    fun parseRunInit(element: JsonElement): Instant? = parseIemTime(element.asObj()?.str("model_init_utc"))

    internal fun parseIemTime(text: String?): Instant? {
        val t = text?.trim()?.replace(' ', 'T') ?: return null
        runCatching { return Instant.parse(t) }
        runCatching { return OffsetDateTime.parse(t).toInstant() }
        return runCatching { LocalDateTime.parse(t).toInstant(ZoneOffset.UTC) }.getOrNull()
    }

    /** The run metadata is garnish (like the forecast's grid series): unreachable is an empty tail. */
    suspend fun runInit(upstream: Upstream, now: Instant): Instant? =
        try {
            parseRunInit(upstream.getJson(IEM_HRRR_META_URL))?.takeIf { !it.isAfter(now) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }

    /**
     * HRRR future-cast tiles as IEM names them (the mobile Radar.kt `hrrr::REFD-F%04d-…` scheme):
     * the quarter-hour ticks after `now`, out to [horizonMinutes] (the contract's 3 h) — up to 12
     * frames ahead of the newest radar scan, each from the run's F-offset `init + offset`, which
     * is also its tile time. Offsets beyond the run's 18 h horizon are dropped.
     */
    fun futureFrames(init: Instant, now: Instant, horizonMinutes: Int = 180): List<RadarFutureFrame> {
        val first = now.truncatedTo(ChronoUnit.MINUTES).let {
            it.plusSeconds(((15 - it.atOffset(ZoneOffset.UTC).minute % 15) * 60L))
        }
        val stamp = IEM_STAMP.format(init)
        val frames = mutableListOf<RadarFutureFrame>()
        val last = now.plusSeconds(horizonMinutes * 60L)
        var target = first
        while (!target.isAfter(last)) {
            val offset = java.time.Duration.between(init, target).toMinutes()
            if (offset in 15..1080 && offset % 15 == 0L) {
                frames += RadarFutureFrame(
                    epochMs = target.toEpochMilli(),
                    layer = "hrrr::REFD-F%04d-%s".format(Locale.ROOT, offset, stamp),
                    label = target.atOffset(ZoneOffset.UTC).format(LABEL),
                    isForecast = true,
                )
            }
            if (offset > 1080) break // later targets only fall further behind the run's horizon
            target = target.plusSeconds(15 * 60L)
        }
        return frames.take(12)
    }

    fun body(now: Instant, runInit: Instant? = null): RadarBody = RadarBody(
        // The SPA joins base/layer/z/x/y, so base is the tile root and layer the full name.
        base = IEM_TILE_BASE,
        frames = frames(now),
        future = runInit?.let { futureFrames(it, now) }.orEmpty(),
        maxZoom = 7,
    )

    private val LABEL: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    private val IEM_STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMddHHmm").withZone(ZoneOffset.UTC)
}
