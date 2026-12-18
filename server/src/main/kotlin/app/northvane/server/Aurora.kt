package app.northvane.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

const val SWPC_KP_URL = "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"

@Serializable
data class KpBand(val timeTag: String, val kp: Double, val kind: String)

@Serializable
data class AuroraBody(val bands: List<KpBand>)

/**
 * NOAA SWPC's planetary K-index forecast, the mobile aurora/Aurora.kt client: one global file
 * (~7 KB, keyless), served as-is so every visitor shares the cached copy.
 */
object Aurora {
    /** Accepts the current list of objects and the older table form (a header row, then rows). */
    fun parse(element: JsonElement): AuroraBody {
        val root = element as? JsonArray ?: throw ApiError.upstream("NOAA's space weather service sent an unexpected answer.")
        val bands = root.mapNotNull { row ->
            val o = row.asObj()
            if (o != null) {
                band(o.str("time_tag"), o.dbl("kp") ?: o.str("kp")?.toDoubleOrNull(), o.str("observed"))
            } else {
                val cells = (row as? JsonArray)?.map { (it as? JsonPrimitive)?.content } ?: return@mapNotNull null
                band(cells.getOrNull(0), cells.getOrNull(1)?.toDoubleOrNull(), cells.getOrNull(2))
            }
        }
        if (bands.isEmpty() && root.isNotEmpty()) {
            throw ApiError.upstream("NOAA's space weather service sent an unexpected answer.")
        }
        return AuroraBody(bands.sortedBy { it.epoch }.map { it.kp })
    }

    private fun band(time: String?, kp: Double?, kind: String?): Band? {
        if (time == null || kp == null || !kp.isFinite()) return null
        // Times are UTC without a zone ("2026-11-03T06:00:00", or with a space in older files).
        val start = runCatching {
            LocalDateTime.parse(time.trim().replace(' ', 'T')).atZone(ZoneId.of("UTC"))
        }.getOrNull() ?: return null
        return Band(
            start.toInstant().toEpochMilli(),
            KpBand(start.format(TIME_TAG), kp.coerceIn(0.0, 9.0), kindOf(kind)),
        )
    }

    private fun kindOf(kind: String?): String = when (kind?.lowercase(Locale.ROOT)) {
        "observed" -> "observed"
        "estimated" -> "estimated"
        else -> "forecast"
    }

    /** Keeps the epoch beside the display string so the sort doesn't parse text back. */
    private class Band(val epoch: Long, val kp: KpBand)

    private val TIME_TAG: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm'Z'")
}
