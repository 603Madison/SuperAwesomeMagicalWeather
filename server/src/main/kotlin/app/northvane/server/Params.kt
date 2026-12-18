package app.northvane.server

import java.util.Locale
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * Query-parameter rules from the contract: lat/lon on every weather endpoint, at most four
 * decimals (NWS itself rounds there, and it keeps the cache keys canonical).
 */
object Params {
    private val DECIMAL = Regex("""^-?\d{1,3}(\.\d{1,4})?$""")

    fun lat(raw: String?): Double = coord(raw, "Latitude", -90.0..90.0)
    fun lon(raw: String?): Double = coord(raw, "Longitude", -180.0..180.0)

    private fun coord(raw: String?, name: String, range: ClosedRange<Double>): Double {
        val text = raw?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw ApiError.badRequest("$name is required, as a number like 40.7128.")
        if (!DECIMAL.matches(text)) {
            throw ApiError.badRequest("$name must be a plain number with at most four decimal places.")
        }
        val value = text.toDoubleOrNull() ?: throw ApiError.badRequest("$name must be a plain number with at most four decimal places.")
        if (value !in range) {
            throw ApiError.badRequest("$name must be between ${range.start} and ${range.endInclusive}.")
        }
        return value
    }

    /** Cache key for a place: the canonical "lat,lon" api.weather.gov expects, 4 decimals. */
    fun key(lat: Double, lon: Double): String = "${plainDecimal(lat, 4)},${plainDecimal(lon, 4)}"

    fun plainDecimal(v: Double, decimals: Int): String {
        val s = String.format(Locale.ROOT, "%.${decimals}f", v)
        val t = if ('.' in s) s.trimEnd('0').trimEnd('.') else s
        return if (t == "-0") "0" else t
    }
}

/** Rounding for the JSON: metric values stay readable without float artifacts. */
internal fun round(v: Double?, places: Int): Double? = v?.let {
    val factor = 10.0.pow(places)
    (it * factor).roundToLong() / factor
}

/** A percent (0..100) as the contract's fraction (0..1). */
internal fun fraction(percent: Double?): Double? = percent?.let { round(it / 100.0, 2) }

/** Minutes-in-hour labels and similar whole-number fields the contract emits as integers. */
internal fun toInt(v: Double?): Int? = v?.let { it.roundToInt() }
