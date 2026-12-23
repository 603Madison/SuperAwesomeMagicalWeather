package com.weather.server

/**
 * Quantitative amounts stated in NWS forecast prose — the server-side port of the mobile core's
 * ForecastDetails.enrichFromText fallback (core/.../nws/GridData.kt, regexes and word table
 * copied verbatim). NWS grids sometimes deliver null or zeroed quantitativePrecipitation for a
 * storm whose period text promises "rainfall amounts between 1 and 2 inches"; without this,
 * those events read dry on the web while the phone shows their amounts (a real case: coastal NH,
 * 2026-12-23). Where the grid does carry numbers, they win; text fills only the gaps.
 */
object TextAmounts {

    /** Amounts in NWS-native units (inches, mph); null when the text states none. */
    data class Parsed(
        val rainIn: Double?,
        val snowIn: Double?,
        val iceIn: Double?,
        val gustMph: Double?,
    )

    private val GUST = Regex("""gusts? as high as (\d+) mph""", RegexOption.IGNORE_CASE)
    private val SNOW = Regex(
        """snow accumulation of (?:around |up to |less than |)(?:(\w+(?:\.\d+)?) to )?(\w+(?:\.\d+)?|half an|a half) inch""",
        RegexOption.IGNORE_CASE,
    )
    private val ICE = Regex("""ice accumulation of (?:around |up to |less than |)(\d*\.?\d+) of an inch""", RegexOption.IGNORE_CASE)
    private val RAIN = Regex("""rainfall amounts? (?:between |of |)(?:around |up to |less than |)([a-z0-9. ]+?)(?: and ([a-z0-9. ]+?))? (?:of an )?inch""", RegexOption.IGNORE_CASE)

    private val WORDS = mapOf(
        "a tenth" to 0.1, "tenth" to 0.1, "a quarter" to 0.25, "quarter" to 0.25, "half an" to 0.5, "a half" to 0.5,
        "half" to 0.5, "three quarters" to 0.75, "one" to 1.0, "two" to 2.0, "three" to 3.0, "four" to 4.0,
        "five" to 5.0, "six" to 6.0, "seven" to 7.0, "eight" to 8.0, "nine" to 9.0, "ten" to 10.0,
    )

    /** Mobile's amount(): a bare number, a word, or a phrase ending in a known word. */
    internal fun amount(text: String?): Double? {
        val t = text?.trim()?.lowercase() ?: return null
        return t.toDoubleOrNull() ?: WORDS[t] ?: WORDS.entries.firstOrNull { t.endsWith(it.key) }?.value
    }

    fun parse(vararg texts: String?): Parsed {
        val text = texts.filterNotNull().joinToString(" ")
        if (text.isBlank()) return Parsed(null, null, null, null)
        val gust = GUST.findAll(text).mapNotNull { it.groupValues[1].toDoubleOrNull() }.maxOrNull()
        // Mobile sums each match's stated amount (its upper bound for "X to Y"), guarded by the
        // pattern matching at all, so "snow ... inch" mentions add up over a day+night pair.
        val snow = SNOW.findAll(text).mapNotNull { m -> amount(m.groupValues[2]) ?: amount(m.groupValues[1]) }.sum()
            .takeIf { SNOW.containsMatchIn(text) }
        val ice = ICE.findAll(text).mapNotNull { it.groupValues[1].toDoubleOrNull() }.sum().takeIf { ICE.containsMatchIn(text) }
        val rain = RAIN.findAll(text).mapNotNull { m -> amount(m.groupValues[2]) ?: amount(m.groupValues[1]) }.sum()
            .takeIf { RAIN.containsMatchIn(text) }
        return Parsed(rain, snow, ice, gust)
    }
}
