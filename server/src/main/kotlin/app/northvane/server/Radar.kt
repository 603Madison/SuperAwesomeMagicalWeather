package app.northvane.server

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

const val IEM_TILE_BASE = "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0"
const val IEM_NEXRAD_LAYER = "nexrad-n0q-900913"

@Serializable
data class RadarFrame(val epochMs: Long, val layer: String, val label: String)

@Serializable
data class RadarBody(val base: String, val frames: List<RadarFrame>, val maxZoom: Int)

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

    fun body(now: Instant): RadarBody = RadarBody(
        // The SPA joins base/layer/z/x/y, so base is the tile root and layer the full name.
        base = IEM_TILE_BASE,
        frames = frames(now),
        maxZoom = 7,
    )

    private val LABEL: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
}
