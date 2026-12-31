package com.weather.server

/**
 * Quantitative amounts stated in NWS forecast prose — the server-side port of the mobile core's
 * ForecastDetails.enrichFromText fallback (core/.../nws/GridData.kt, regexes and word table
 * copied verbatim, with its 2026-12-28 best-estimate rules). NWS grids sometimes deliver null or zeroed quantitativePrecipitation for a
 * storm whose period text promises "rainfall amounts between 1 and 2 inches"; without this,
 * those events read dry on the web while the phone shows their amounts (a real case: coastal NH,
 * 2026-12-23). Where the grid does carry numbers, they win; text fills only the gaps (see
 * routes/ForecastRoutes.kt pick: a grid zero gives way only to prose promising more than nothing).
 */
object TextAmounts {

    /**
     * One stated amount: [best] is the figure we show, [floor] the least the prose promises.
     * "1 to 2 inches" is 1.5 (floor 1); "less than one inch" / "up to an inch" is a 0-to-X range,
     * so half of it (floor 0); "around 2 inches" is 2 (floor 2). Core's ForecastDetails.Stated.
     */
    data class Stated(val best: Double, val floor: Double) {
        /** The same statement in other units (inches → mm for the contract). */
        fun map(f: (Double) -> Double) = Stated(f(best), f(floor))
    }

    /** Amounts in NWS-native units (inches, mph); null when the text states none. */
    data class Parsed(
        val rain: Stated?,
        val snow: Stated?,
        val ice: Stated?,
        val gustMph: Double?,
    ) {
        val rainIn: Double? get() = rain?.best
        val snowIn: Double? get() = snow?.best
        val iceIn: Double? get() = ice?.best
    }

    private val GUST = Regex("""gusts? as high as (\d+) mph""", RegexOption.IGNORE_CASE)
    // Group 1 is the qualifier ("less than", "up to", "around"); 2 and 3 the amounts.
    private val SNOW = Regex(
        """snow accumulation of (around |up to |less than |)(?:(\w+(?:\.\d+)?) to )?(\w+(?:\.\d+)?|half an|a half) inch""",
        RegexOption.IGNORE_CASE,
    )
    private val ICE = Regex("""ice accumulation of (around |up to |less than |)()(\d*\.?\d+) of an inch""", RegexOption.IGNORE_CASE)
    private val RAIN = Regex("""rainfall amounts? (?:between |of |)(around |up to |less than |)([a-z0-9. ]+?)(?: (?:and|to) ([a-z0-9. ]+?))? (?:of an )?inch""", RegexOption.IGNORE_CASE)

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

    private fun stated(m: MatchResult): Stated? {
        val qualifier = m.groupValues[1].trim().lowercase()
        val low = amount(m.groupValues[2])
        val high = amount(m.groupValues[3])
        return when {
            low != null && high != null -> Stated((low + high) / 2.0, minOf(low, high))
            high == null && low == null -> null
            qualifier == "less than" || qualifier == "up to" -> (high ?: low)!!.let { Stated(it / 2.0, 0.0) }
            else -> (high ?: low)!!.let { Stated(it, it) }
        }
    }

    /**
     * A day's amount from its period texts: within ONE period the forecasters often restate the
     * same figure ("rainfall amounts between 1 and 2 inches ... new rainfall amounts between 1
     * and 2 inches"), so a period counts its largest statement once; the day and night periods
     * are separate amounts and add. Null when no period states one.
     */
    private fun statedAmount(regex: Regex, periods: List<String>): Stated? {
        val perPeriod = periods.mapNotNull { text -> regex.findAll(text).mapNotNull(::stated).maxByOrNull { it.best } }
        if (perPeriod.isEmpty()) return null
        return Stated(perPeriod.sumOf { it.best }, perPeriod.sumOf { it.floor })
    }

    /**
     * [periods] are the day's period texts (day, then night), each read on its own. 2026-12-28
     * (core commit "Storm totals: a best estimate, not an upper bound"): the prose is a best
     * estimate — range midpoints, half of a "less than"/"up to" bound, each period's largest
     * statement once — no longer the upper bound summed over every mention.
     */
    fun parse(vararg periods: String?): Parsed {
        val texts = periods.filterNotNull().filter { it.isNotBlank() }
        if (texts.isEmpty()) return Parsed(null, null, null, null)
        val gust = texts.flatMap { t -> GUST.findAll(t).mapNotNull { it.groupValues[1].toDoubleOrNull() }.toList() }.maxOrNull()
        return Parsed(statedAmount(RAIN, texts), statedAmount(SNOW, texts), statedAmount(ICE, texts), gust)
    }
}
