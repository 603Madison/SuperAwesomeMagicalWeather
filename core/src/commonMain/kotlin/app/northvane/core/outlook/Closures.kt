package app.northvane.core.outlook

import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.Likelihood
import app.northvane.core.model.MorningIce
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.OutageRisk
import app.northvane.core.time.*
import kotlin.math.roundToInt

/**
 * Closure likelihood for a morning, in the two tiers people actually ask about:
 * schools/government/offices, and grocery/big-box/fast food. They are separated because the
 * real thresholds differ by roughly a factor of two: a district rolls buses at a few inches
 * and wet roads, while a supermarket stays open until the lot, the deliveries, or the staffing
 * actually fail.
 *
 * Scores are 0–100 against the morning commute (6:30–8:30 local), from the overnight snowfall,
 * ice, and how cold the commute is. Wind is not an input: buses run in wind, not under it
 * (owner, 2026-12-28). The web port (web/src/lib/closures.ts)
 * must match this file case for case: golden vectors in docs/models/storm-v2-vectors.json are
 * asserted by BOTH suites (StormV2VectorsTest here, web/test/storm-v2.test.mjs there);
 * ClosuresTest covers the scenarios behind the rules.
 *
 * Every fact is read inside ONE morning's window — 18:00 the evening before through the end of
 * the commute (8:30) — so another day's snow, even in the same hour list, never moves it.
 */

/** Which doors we are predicting. */
enum class ClosureTier { SCHOOL, STORES }

/** Result bands; the same ladder reads differently per tier (the UI labels it). */
enum class ClosureBand { NONE, POSSIBLE, LIKELY, SHUT }

/**
 * One input that moved a closure score; [value] is metric (cm, mm, °C, km/h). [likelihood] is
 * set on BLACK_ICE only, so the why-line can say "likely" or "possible" truthfully.
 */
data class ClosureFactor(val kind: Kind, val value: Double? = null, val likelihood: Likelihood? = null) {
    enum class Kind {
        SNOW_BY_COMMUTE,
        SNOW_IN_COMMUTE,
        BLACK_ICE,
        ICE,
        COMMUTE_TEMP,
        OVERNIGHT_PEAK,
        EARLY_END,
        STORES_SNOW,
        BACK_TO_BACK,
        OUTAGE,
    }
}

data class ClosureRisk(val tier: ClosureTier, val score: Int, val band: ClosureBand, val factors: List<ClosureFactor>) {
    /** Below this the card is hidden entirely: no story, no banner. */
    val visible: Boolean get() = score >= Closures.VISIBLE_SCORE
}

object Closures {

    /** The show/hide floor for every closure tier (owner recalibration 2026-12-26, with the
     *  POSSIBLE band): below it the whole topic stays quiet, because nothing is happening. */
    const val VISIBLE_SCORE = 30

    /** The school/government call for [day]'s morning. */
    fun school(day: DailyForecast, hours: List<HourlyForecast>, morning: MorningIce?, zone: ZoneId): ClosureRisk {
        val facts = CommuteFacts.of(day, hours, zone)
        val factors = mutableListOf<ClosureFactor>()
        var score = 0.0

        // Snow standing on roads by the commute drives district calls first.
        if (facts.snowByCommuteCm >= 2.5) {
            score += ramp(facts.snowByCommuteCm, listOf(2.5 to 15.0, 8.0 to 45.0, 15.0 to 75.0, 25.0 to 95.0))
            factors += ClosureFactor(ClosureFactor.Kind.SNOW_BY_COMMUTE, facts.snowByCommuteCm)
        }
        // Falling snow during the commute hour or two: buses crawl, runs get cut.
        if (facts.snowInCommuteCm >= 3.0) {
            score += 20.0
            factors += ClosureFactor(ClosureFactor.Kind.SNOW_IN_COMMUTE, facts.snowInCommuteCm)
        } else if (facts.snowInCommuteCm >= 1.5) {
            score += 10.0
            factors += ClosureFactor(ClosureFactor.Kind.SNOW_IN_COMMUTE, facts.snowInCommuteCm)
        }
        when (morning?.blackIce) {
            // Recalibrated (2026-12-26, owner feedback): black ice WITHOUT snow is a two-hour
            // delay story at most — it must not read as closure on its own, and mere "possible"
            // ice no longer nudges the card above its show-nothing floor.
            Likelihood.LIKELY -> {
                score = maxOf(score, 45.0)
                factors += ClosureFactor(ClosureFactor.Kind.BLACK_ICE, likelihood = Likelihood.LIKELY)
            }
            Likelihood.POSSIBLE -> {
                score += 12.0
                factors += ClosureFactor(ClosureFactor.Kind.BLACK_ICE, likelihood = Likelihood.POSSIBLE)
            }
            null -> Unit
        }
        if (facts.iceMm >= 2.5) {
            score = maxOf(score, 70.0)
            factors += ClosureFactor(ClosureFactor.Kind.ICE, facts.iceMm)
        }
        // A melting commute shrinks a plowable event; deep cold keeps roads bad and buses grounded.
        val temp = facts.commuteTempC
        if (temp != null && score > 0) {
            if (temp >= -1.0) {
                score *= 0.7
                factors += ClosureFactor(ClosureFactor.Kind.COMMUTE_TEMP, temp)
            } else if (temp <= -18.0) {
                score += 10.0
                factors += ClosureFactor(ClosureFactor.Kind.COMMUTE_TEMP, temp)
            }
        }
        if (facts.peakInOvernightWindow) {
            score *= 1.15 // peaking 4–9 AM lands squarely on the plow queue
            factors += ClosureFactor(ClosureFactor.Kind.OVERNIGHT_PEAK)
        } else if (facts.overByDawn && facts.snowByCommuteCm < 8) {
            score *= 0.7 // done before dawn: roads drain or get treated first
            factors += ClosureFactor(ClosureFactor.Kind.EARLY_END)
        }
        // 2026-12-28 (owner: "gusts should not cause delays and closings, that is inaccurate"):
        // wind left the closure model entirely — schools close for snow and ice, not drafts.
        // Low confidence in the precipitation itself softens the call, like the app's ranges.
        val chance = day.precipitationChance
        if (chance != null && chance < 60) score *= 0.5 + chance / 120.0

        val s = score.roundToInt().coerceIn(0, 100)
        return ClosureRisk(ClosureTier.SCHOOL, s, bandFor(s), factors)
    }

    /** The grocery/big-box/fast-food call for [day]'s morning and day. */
    fun stores(day: DailyForecast, hours: List<HourlyForecast>, adjacent: List<DailyForecast>, outage: OutageRisk?, morning: MorningIce?, zone: ZoneId): ClosureRisk {
        val facts = CommuteFacts.of(day, hours, zone)
        val factors = mutableListOf<ClosureFactor>()
        var score = 0.0

        val depth = facts.snowByCommuteCm + facts.snowInCommuteCm
        if (depth >= 10) {
            score += ramp(depth, listOf(10.0 to 20.0, 20.0 to 55.0, 30.0 to 85.0))
            factors += ClosureFactor(ClosureFactor.Kind.STORES_SNOW, depth)
        }
        if (facts.iceMm >= 6) {
            score = maxOf(score, 60.0) // glaze shuts parking lots and deliveries outright
            factors += ClosureFactor(ClosureFactor.Kind.ICE, facts.iceMm)
        } else if (morning?.blackIce != null && depth >= 5) {
            score += 15.0
            factors += ClosureFactor(ClosureFactor.Kind.BLACK_ICE, likelihood = morning.blackIce)
        }
        // Back-to-back storm days: lots and doorways never get fully cleared between them.
        val neighborHeavy = adjacent.any { (it.snowMm ?: 0.0) >= 50.0 || (it.iceMm ?: 0.0) >= 2.0 }
        if (neighborHeavy && depth >= 5) {
            score *= 1.1
            factors += ClosureFactor(ClosureFactor.Kind.BACK_TO_BACK)
        }
        if (outage != null && outage.level >= OutageLevel.HIGH &&
            // 2026-12-28 (owner): gust-driven outages must not close stores either — the back
            // door the school fix would otherwise leave open. The outage term stands only when
            // the outage's own model says the cause is weight on the lines: ice or snow.
            outage.factors.any { it.kind == app.northvane.core.model.OutageFactor.Kind.ICE ||
                it.kind == app.northvane.core.model.OutageFactor.Kind.WET_SNOW ||
                it.kind == app.northvane.core.model.OutageFactor.Kind.SNOW }
        ) {
            score += 15.0 // staff can't get in; registers need power
            factors += ClosureFactor(ClosureFactor.Kind.OUTAGE)
        }
        val s = score.roundToInt().coerceIn(0, 100)
        return ClosureRisk(ClosureTier.STORES, s, bandFor(s), factors)
    }

    /** Same band ladder for both tiers; the UI words them differently. POSSIBLE starts where a
     *  real headline exists — faint nudges stay hidden (VISIBLE_SCORE). */
    internal fun bandFor(s: Int) = when {
        s >= 70 -> ClosureBand.SHUT
        s >= 45 -> ClosureBand.LIKELY
        s >= VISIBLE_SCORE -> ClosureBand.POSSIBLE
        else -> ClosureBand.NONE
    }

    /** Piecewise-linear, the OutageEstimator's helper. */
    internal fun ramp(x: Double, points: List<Pair<Double, Double>>): Double {
        if (points.isEmpty() || x < points.first().first) return 0.0
        if (x >= points.last().first) return points.last().second
        for (i in 1 until points.size) {
            val (x0, y0) = points[i - 1]
            val (x1, y1) = points[i]
            if (x <= x1) return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
        }
        return points.last().second
    }

    /** The morning facts both tiers read, computed once from the hours in the place's zone. */
    internal class CommuteFacts(
        val snowByCommuteCm: Double,
        val snowInCommuteCm: Double,
        val iceMm: Double,
        val commuteTempC: Double?,
        val peakInOvernightWindow: Boolean,
        val overByDawn: Boolean,
    ) {
        companion object {
            fun of(day: DailyForecast, hours: List<HourlyForecast>, zone: ZoneId): CommuteFacts {
                // Snowfall from 6 PM the evening before piles up overnight; the commute itself
                // is 6:30–8:30. All boundaries as instants, like PipeFreeze.window().
                val pileStart = day.date.minusDays(1).atTime(18, 0).atZone(zone).toInstant()
                val pileEnd = day.date.atTime(7, 0).atZone(zone).toInstant()
                val windowStart = day.date.atTime(6, 30).atZone(zone).toInstant()
                val windowEnd = day.date.atTime(8, 30).atZone(zone).toInstant()
                val dawn = day.date.atTime(5, 0).atZone(zone).toInstant()
                val peakFrom = day.date.atTime(4, 0).atZone(zone).toInstant()
                val peakTo = day.date.atTime(9, 0).atZone(zone).toInstant()

                var by = 0.0
                var inWindow = 0.0
                var ice = 0.0
                var coldest: Double? = null
                var peakAt: Instant? = null
                var peakCm = 0.0
                var lastFalling: Instant? = null
                for (h in hours) {
                    val t = h.time
                    // 2026-12-28 review: the peak and the last snowy hour were read over every
                    // hour given, so a separate snow three days later cancelled this morning's
                    // EARLY_END (26 → 37) and OVERNIGHT_PEAK only fired for the week's heaviest
                    // hour. Only this morning's window counts now.
                    val inMorning = !t.isBefore(pileStart) && !t.isAfter(windowEnd)
                    // snowMm is depth in millimetres across the model (MorningIceEstimator
                    // turns it to liquid by /10); closure talk is depth, so mm → cm.
                    val snowCm = (h.snowMm ?: 0.0) / 10.0
                    if (!t.isBefore(pileStart) && t.isBefore(pileEnd)) by += snowCm
                    if (!t.isBefore(windowStart) && t.isBefore(windowEnd)) {
                        inWindow += snowCm
                        h.temperatureC?.let { coldest = if (coldest == null || it < coldest!!) it else coldest }
                    }
                    if (inMorning) ice += h.iceMm ?: 0.0
                    if (inMorning && snowCm > 0 && snowCm > peakCm) {
                        peakCm = snowCm
                        peakAt = t
                    }
                    if (inMorning && (snowCm > 0 || (h.iceMm ?: 0.0) > 0)) lastFalling = t
                }
                val overnightPeak = peakAt != null && !peakAt.isBefore(peakFrom) && peakAt.isBefore(peakTo)
                // 2026-12-28: a morning with no snow or ice at all used to count as "over by
                // dawn", so a dry black-ice morning got EARLY_END ("storm finishing before
                // dawn", ×0.7). Only a storm that actually fell this morning can finish early.
                val overByDawn = lastFalling != null && lastFalling.isBefore(dawn)
                return CommuteFacts(by, inWindow, ice, coldest, overnightPeak, overByDawn)
            }
        }
    }
}
