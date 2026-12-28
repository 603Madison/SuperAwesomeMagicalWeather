package app.northvane.core.outlook

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.ObservedDay
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.WeatherAlert
import app.northvane.core.nws.ForecastDetails
import app.northvane.core.time.*
import kotlin.math.roundToInt

/**
 * Flood risk for a forecast day — the third neighbour on the risk-chip row, next to power
 * outage and black ice (added on the owner's request, beside the #26 cockpit work).
 *
 * It reads the same three signals a flood manager does, in order of authority:
 *
 * 1. **NWS flood products covering the day**. An issued Flash Flood Warning means water is
 *    already doing damage; nothing we compute outranks that. Event-name floors: the
 *    longest matching product name wins (see [FloodRiskModel.ALERT_FLOORS]).
 * 2. **The rain itself**: daily total, plus the heaviest single hour (a 30 mm/h burst floods
 *    sewers that 30 mm spread over a day would not).
 * 3. **How full the ground already is**: seven days of observed precipitation, from the same
 *    ACIS history the frost/GDD outlooks read. 100 mm onto parched soil soaks in; the same
 *    onto saturated soil becomes overland flow. Frozen ground runs off too (approximated by
 *    a cold week, like the mud model's FROZEN proxy).
 *
 * A nearby USGS gauge rising fast adds a riverine component when the platform has one (the
 * web fetches /api/rivers; the phone passes null unless water features are on) — optional by
 * design, so absence never changes the other terms.
 *
 * The web port (web/src/lib/flood.ts) must agree case for case: golden vectors live in
 * docs/models/storm-v2-vectors.json ("flood" array), asserted by both suites.
 */
data class FloodFactor(val kind: Kind, val value: Double? = null, val detail: String? = null) {
    enum class Kind {
        /** A flood-series NWS product covers the day. */
        ALERT,
        /** The day's liquid total. */
        RAIN_TOTAL,
        /** The heaviest forecast hour. */
        RAIN_RATE,
        /** Antecedent rain in the prior seven observed days. */
        ANTECEDENT,
        /** A cold, frozen week: rain runs off instead of soaking in. */
        FROZEN_RUNOFF,
        /** A nearby gauge stage climbing fast. */
        RIVER_RISING,
    }
}

/** level reuses OutageLevel's four rungs and colors: LOW, ELEVATED, HIGH, VERY_HIGH. */
data class FloodRisk(
    val level: OutageLevel,
    val score: Int,
    val factors: List<FloodFactor>,
    /** The flood-series alert event, when one drove the answer (chips quote it). */
    val alertEvent: String? = null,
) {
    val hasRisk: Boolean get() = factors.isNotEmpty()
}

object FloodRiskModel {

    /**
     * Floors by NWS event name. Matched LONGEST NAME FIRST (2026-12-28 review): the old
     * first-match `contains` over an ordered table put "Flood Warning"/"Flood Watch" ahead of
     * the coastal entries, so a Coastal Flood Warning floored at 85 instead of 70 and a Coastal
     * Flood Watch/Advisory at 40 instead of 35. Longest-first keeps legacy variants ("Areal
     * Flood Warning") on their family's floor while every real product hits its own row.
     * "Coastal Flood Message" was dropped: it is not an NWS product.
     */
    internal val ALERT_FLOORS: Map<String, Double> = mapOf(
        "Flash Flood Warning" to 90.0,
        "Flood Warning" to 85.0, // also legacy River Flood / Urban & Small Stream / Areal variants
        "Tsunami Warning" to 95.0,
        // 2026-12-25 recalibration (owner: "too sensitive again" — a Flood Watch plus ~3 in
        // read "Very high" with nothing actually over banks): Watches promise POSSIBILITY, so
        // they floor like an Advisory does — ELEVATED alone — and the rain itself, capped below
        // the warning rung, carries a wet Watch day up to HIGH.
        "Flash Flood Watch" to 40.0,
        "Flood Watch" to 40.0,
        "Tsunami Watch" to 40.0,
        "Tsunami Advisory" to 40.0,
        "Coastal Flood Warning" to 70.0,
        "Lakeshore Flood Warning" to 70.0,
        "Coastal Flood Watch" to 35.0,
        "Lakeshore Flood Watch" to 35.0,
        "Coastal Flood Advisory" to 35.0,
        "Lakeshore Flood Advisory" to 35.0,
        "Flood Advisory" to 40.0,
        "Hydrologic Outlook" to 25.0,
    )

    private val FLOORS_LONGEST_FIRST = ALERT_FLOORS.entries.sortedByDescending { it.key.length }

    /** The floor for an NWS [event] name, or null when it is not a flood-series product. */
    internal fun floorFor(event: String): Double? =
        FLOORS_LONGEST_FIRST.firstOrNull { event.contains(it.key, ignoreCase = true) }?.value

    /** [riverChange6hM]: 6-hour stage change of the nearest gauge within ~15 km, if any. */
    fun estimate(
        day: DailyForecast,
        hours: List<HourlyForecast>,
        history: List<ObservedDay>,
        alerts: List<WeatherAlert>,
        zone: ZoneId,
        riverChange6hM: Double? = null,
    ): FloodRisk {
        val factors = mutableListOf<FloodFactor>()

        // 1) Official products dominate: find the highest floor among alerts overlapping the day.
        val (from, to) = ForecastDetails.dayWindow(day, zone) // the app's 06:00→06:00 day
        var alertFloor = 0.0
        var alertEvent: String? = null
        for (alert in alerts) {
            val start = alert.onset ?: alert.effective ?: alert.sent ?: continue
            val end = alert.ends ?: alert.expires ?: continue
            if (!end.isAfter(from) || !start.isBefore(to)) continue
            val floor = floorFor(alert.event) ?: continue
            if (floor > alertFloor) {
                alertFloor = floor
                alertEvent = alert.event
            }
        }
        if (alertFloor > 0.0) factors += FloodFactor(FloodFactor.Kind.ALERT, alertFloor, alertEvent)
        // The score starts from the WATER story; the product joins as a floor at the end
        // (see the 2026-12-25 note below) — never stacked on top of the rain it warns about.
        var score = 0.0

        // 2) Rain amount and the heaviest hour.
        val total = day.precipitationMm ?: 0.0
        if (total >= 25.0) {
            score += Closures.ramp(total, listOf(25.0 to 15.0, 50.0 to 35.0, 75.0 to 60.0, 100.0 to 80.0))
            factors += FloodFactor(FloodFactor.Kind.RAIN_TOTAL, total)
        }
        val dayHours = hours.filter { !it.time.isBefore(from) && it.time.isBefore(to) }
        val worstHour = dayHours.maxOfOrNull { it.precipitationMm ?: 0.0 } ?: 0.0
        if (worstHour >= 12.0) {
            score += if (worstHour >= 25.0) 30.0 else 15.0
            factors += FloodFactor(FloodFactor.Kind.RAIN_RATE, worstHour)
        }

        // 3) How full the ground already is (seven days ending before this one).
        val prior = history.filter { it.date < day.date }.sortedByDescending { it.date }.take(7)
        if (prior.size >= 4) { // thin history (fresh install, sparse ACIS) stays silent
            val antecedent = prior.sumOf { it.precipMm ?: 0.0 }
            if (antecedent >= 75.0 && total > 0) {
                // Multiply the rain's own contribution AND add a floor: 20 mm onto ground that
                // cannot drink anymore floods, even though 20 mm onto a drought would not.
                if (antecedent >= 120.0) score = score * 1.5 + 20.0 else score = score * 1.25 + 10.0
                factors += FloodFactor(FloodFactor.Kind.ANTECEDENT, antecedent)
            }
            val coldWeek = prior.mapNotNull { it.highC }.average().takeIf { it.isFinite() && it <= 0.0 }
            if (coldWeek != null && total >= 10.0 && (day.snowMm ?: 0.0) < total * 5) {
                // Rain, not snow, onto a frozen week: runoff without the soak-in credit.
                score += 10.0
                factors += FloodFactor(FloodFactor.Kind.FROZEN_RUNOFF, coldWeek)
            }
        }

        // 4) Optional riverine signal from a nearby gauge.
        if (riverChange6hM != null) {
            if (riverChange6hM >= 0.6) {
                score += 25.0
                factors += FloodFactor(FloodFactor.Kind.RIVER_RISING, riverChange6hM)
            } else if (riverChange6hM >= 0.3) {
                score += 15.0
                factors += FloodFactor(FloodFactor.Kind.RIVER_RISING, riverChange6hM)
            }
        }

        // 2026-12-25 (owner, the day after the Portsmouth fix): a product is an AUTHORITY, not
        // an extra rain gauge. The alert floors the water story rather than summing with it,
        // and the top rung belongs to the products (or a gauge) that say water is actually
        // coming over banks — a Watch with three inches reads HIGH, a Warning reads VERY_HIGH.
        score = maxOf(score, alertFloor)
        val severe = alertFloor >= 70.0 || (riverChange6hM ?: 0.0) >= 0.6
        if (!severe && score > 69.0) score = 69.0

        val s = score.roundToInt().coerceIn(0, 100)
        val level = when {
            s >= 70 -> OutageLevel.VERY_HIGH
            s >= 45 -> OutageLevel.HIGH
            // 2026-12-26 recalibration (owner: too many cards "pop when nothing is happening"):
            // ELEVATED starts at 30, matching the closure visibility floor.
            s >= 30 -> OutageLevel.ELEVATED
            else -> OutageLevel.LOW
        }
        return FloodRisk(level, s, factors, alertEvent)
    }
}
