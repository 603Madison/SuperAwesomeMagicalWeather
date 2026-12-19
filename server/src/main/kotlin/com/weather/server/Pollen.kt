package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import java.time.LocalDate
import java.util.Locale

const val POLLEN_BASE = "https://pollen.googleapis.com"

@Serializable
data class PollenTypeOut(val code: String, val displayName: String?, val index: Double?, val category: String?)

@Serializable
data class PollenDayOut(val date: String, val types: List<PollenTypeOut>)

@Serializable
data class PollenBody(val available: Boolean, val days: List<PollenDayOut>, val treeIndex: Double?, val grassIndex: Double?, val weedIndex: Double?)

/** Without SAMW_POLLEN_KEY this is the whole answer (200): the SPA hides the pollen card silently. */
@Serializable
data class PollenUnavailable(val available: Boolean)

/**
 * Google Pollen (mobile core/.../pollen/PollenClient.kt): the 5-day Universal Pollen Index per
 * type on a 1 km grid. The key rides in the X-Goog-Api-Key header, never the URL, so it can't
 * land in caches or logs — and Google bills per request, hence the 6 h cache the mobile client
 * uses as its refresh floor too.
 */
object Pollen {
    suspend fun forecast(upstream: Upstream, lat: Double, lon: Double, apiKey: String): PollenBody {
        // ~1 km is the product's own grid resolution (mobile PollenClient.coarse), %.2f is that.
        val url = "$POLLEN_BASE/v1/forecast:lookup" +
            "?location.latitude=${"%.2f".format(Locale.ROOT, lat)}&location.longitude=${"%.2f".format(Locale.ROOT, lon)}" +
            "&days=5&languageCode=en&plantsDescription=false"
        return parse(upstream.getJson(url, headers = mapOf("X-Goog-Api-Key" to apiKey)))
    }

    /** The contract's maxima: one entry per day per type (the max of duplicates), plus today's three headline indexes. */
    fun parse(element: JsonElement): PollenBody {
        val root = element.asObj() ?: throw ApiError.upstream("The pollen service sent an unexpected answer.")
        val days = root.arr("dailyInfo").orEmpty().mapNotNull { d ->
            val day = d.asObj() ?: return@mapNotNull null
            val date = parseDate(day.obj("date")) ?: return@mapNotNull null
            PollenDayOut(
                date = date.toString(),
                types = day.arr("pollenTypeInfo").orEmpty().mapNotNull { t ->
                    val o = t.asObj() ?: return@mapNotNull null
                    val code = o.str("code") ?: return@mapNotNull null
                    val info = o.obj("indexInfo")
                    PollenTypeOut(
                        code = code,
                        displayName = o.str("displayName") ?: code.lowercase(Locale.ROOT).replaceFirstChar { it.uppercase(Locale.ROOT) },
                        // Google answers 0..5 integers here; the contract shows a double either way.
                        index = info?.dbl("value")?.let { round(it, 1) },
                        category = info?.str("category")?.let(::displayCategory),
                    )
                },
            )
        }
        // The first day the API returns is the place's own today (mobile parity, no zone needed).
        val today = days.firstOrNull()?.types.orEmpty()
        fun maxIndex(vararg codes: String): Double? =
            codes.mapNotNull { c -> today.filter { it.code.equals(c, ignoreCase = true) }.mapNotNull { it.index }.maxOrNull() }.maxOrNull()
        return PollenBody(
            available = true,
            days = days,
            treeIndex = maxIndex("TREE"),
            grassIndex = maxIndex("GRASS"),
            weedIndex = maxIndex("WEED"),
        )
    }

    /** "VERY_HIGH" -> "Very High": the contract shows categories title-cased, upstream sends enum names. */
    internal fun displayCategory(raw: String): String =
        raw.lowercase(Locale.ROOT).split('_', ' ').filter { it.isNotBlank() }
            .joinToString(" ") { it.replaceFirstChar { c -> c.uppercase(Locale.ROOT) } }

    private fun parseDate(o: JsonElement?): LocalDate? {
        val d = o?.asObj() ?: return null
        val year = d.int("year") ?: return null
        val month = d.int("month") ?: return null
        val day = d.int("day") ?: return null
        return runCatching { LocalDate.of(year, month, day) }.getOrNull()
    }
}
