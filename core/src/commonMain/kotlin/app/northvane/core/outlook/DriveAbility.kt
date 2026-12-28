package app.northvane.core.outlook

import app.northvane.core.model.HourlyForecast
import app.northvane.core.time.*

/**
 * Drive-ability: is the road you'd drive on right now safe, marginal, or a reason to stay home?
 * A 0–4 ladder over the same hourly numbers the hazard models read — accumulation, accretion,
 * falling rates, slush temperatures, blowing snow — rolled up into the windows people actually
 * ask about: the morning commute, the evening commute, tonight.
 *
 * The web port (web/src/lib/drive.ts) must agree case for case; golden vectors live in
 * docs/models/storm-v2-vectors.json, asserted by both suites.
 */
enum class DriveLevel(val label: String) {
    GOOD("Good to drive"),
    WATCH("Drive with attention"),
    CAUTION("Poor roads: allow time"),
    POOR("Bad: avoid if you can"),
    STAY_HOME("Stay home"),
}

/** What pushed an hour or a window down the ladder; [value] metric (cm, mm, km/h). */
data class DriveReason(val kind: Kind, val value: Double? = null) {
    enum class Kind {
        ICE_ON_ROAD,
        SNOW_COVERED,
        SNOW_FALLING,
        HEAVY_RATE,
        SLUSH,
        FREEZE_AFTER_RAIN,
        BLOWING_SNOW,
        DEEP_RECENT_SNOW,
        WET,
    }
}

/** One hour's road state: the strip the UI draws, and the input to window roll-ups. */
data class DriveHour(val time: Instant, val level: DriveLevel, val reasons: List<DriveReason>)

/** A commute window (or "tonight") with its worst hour and the reasons behind it. */
data class DriveWindow(val name: Name, val level: DriveLevel, val worstAt: Instant?, val reasons: List<DriveReason>) {
    enum class Name { MORNING, EVENING, TONIGHT }
}

data class DriveReport(val day: LocalDate, val hours: List<DriveHour>, val windows: List<DriveWindow>)

object DriveAbility {

    /** Road state for one hour. [snowCoveredCm] is standing snow on roads entering the hour. */
    fun forHour(h: HourlyForecast, snowCoveredCm: Double): DriveLevel = reasonsFor(h, snowCoveredCm).first

    /** The full hour strip for a day: states plus the standing-snow ledger that drives them. */
    fun hourly(hours: List<HourlyForecast>): List<DriveHour> {
        var standing = 0.0 // cm on the roads, melted away near/below freezing thresholds below
        return hours.map { h ->
            val snowCm = (h.snowMm ?: 0.0) / 10.0
            val (level, reasons) = reasonsFor(h, standing)
            // Snow accumulates while it falls cold; a warm hour melts the deck (the app's
            // slush-then-clear behaviour: melt credit only when air is at or above 1 °C).
            standing += if (h.temperatureC != null && h.temperatureC!! >= 1.0) -maxOf(snowCm * 2.0, 1.0) else snowCm
            if (standing < 0) standing = 0.0
            DriveHour(h.time, level, reasons)
        }
    }

    /** Roll the strip up into the three windows a person plans around. */
    fun windows(day: LocalDate, strip: List<DriveHour>, zone: ZoneId): List<DriveWindow> {
        val morning = window(DriveWindow.Name.MORNING, day.atTime(6, 30), day.atTime(8, 30), zone, strip)
        val evening = window(DriveWindow.Name.EVENING, day.atTime(15, 0), day.atTime(18, 0), zone, strip)
        val tonight = window(DriveWindow.Name.TONIGHT, day.atTime(21, 0), day.plusDays(1).atTime(0, 0), zone, strip)
        return listOfNotNull(morning, evening, tonight)
    }

    /** Full report for a place-day. */
    fun report(day: LocalDate, hours: List<HourlyForecast>, zone: ZoneId): DriveReport {
        val strip = hourly(hours)
        return DriveReport(day, strip, windows(day, strip, zone))
    }

    /**
     * The report the apps show for [day]: the strip holds only [day]'s own hours, but the
     * standing-snow ledger starts at 18:00 the evening before (the same pile start as
     * [Closures]), so 20 cm falling 6–11 PM still covers the morning commute's roads. Before
     * 2026-12-28 the callers passed only the day's hours and the ledger started at midnight:
     * an evening dump followed by a dry, cold night read "Roads looking fine" while the closure
     * rows on the same card read SHUT. [hours] may be the whole forecast; null when [day] has
     * no hours.
     */
    fun forDay(day: LocalDate, hours: List<HourlyForecast>, zone: ZoneId): DriveReport? {
        val ledgerStart = day.minusDays(1).atTime(18, 0).atZone(zone).toInstant()
        val dayStart = day.atTime(0, 0).atZone(zone).toInstant()
        val dayEnd = day.plusDays(1).atTime(0, 0).atZone(zone).toInstant()
        val span = hours.filter { !it.time.isBefore(ledgerStart) && it.time.isBefore(dayEnd) }.sortedBy { it.time }
        val strip = hourly(span).filter { !it.time.isBefore(dayStart) }
        if (strip.isEmpty()) return null
        return DriveReport(day, strip, windows(day, strip, zone))
    }

    private fun window(name: DriveWindow.Name, from: LocalDateTime, to: LocalDateTime, zone: ZoneId, strip: List<DriveHour>): DriveWindow? {
        val start = from.atZone(zone).toInstant()
        val end = to.atZone(zone).toInstant()
        val inside = strip.filter { !it.time.isBefore(start) && it.time.isBefore(end) }
        if (inside.isEmpty()) return null
        val worst = inside.maxByOrNull { it.level.ordinal }!!
        val reasons = inside.filter { it.level == worst.level }.flatMap { it.reasons }.distinctBy { it.kind }
        return DriveWindow(name, worst.level, worst.time, reasons)
    }

    private fun reasonsFor(h: HourlyForecast, standingCm: Double): Pair<DriveLevel, List<DriveReason>> {
        val reasons = mutableListOf<DriveReason>()
        var level = DriveLevel.GOOD
        val snowCm = (h.snowMm ?: 0.0) / 10.0
        val iceMm = h.iceMm ?: 0.0
        val liquid = h.precipitationMm ?: 0.0
        val temp = h.temperatureC
        val gust = h.windGustKph

        fun atLeast(l: DriveLevel) {
            if (l.ordinal > level.ordinal) level = l
        }

        // Glaze is the worst surface there is.
        if (iceMm >= 4) {
            reasons += DriveReason(DriveReason.Kind.ICE_ON_ROAD, iceMm); atLeast(DriveLevel.STAY_HOME)
        } else if (iceMm >= 0.5) {
            reasons += DriveReason(DriveReason.Kind.ICE_ON_ROAD, iceMm); atLeast(DriveLevel.POOR)
        } else if (iceMm > 0) {
            reasons += DriveReason(DriveReason.Kind.ICE_ON_ROAD, iceMm); atLeast(DriveLevel.CAUTION)
        }
        // A snowpack already down, plus more falling, is plow-queue arithmetic.
        if (standingCm >= 15 && snowCm > 0) {
            reasons += DriveReason(DriveReason.Kind.DEEP_RECENT_SNOW, standingCm); atLeast(DriveLevel.STAY_HOME)
        } else if (standingCm >= 2.5 && snowCm > 0) {
            reasons += DriveReason(DriveReason.Kind.SNOW_COVERED, standingCm); atLeast(DriveLevel.CAUTION)
        } else if (standingCm >= 2.5) {
            reasons += DriveReason(DriveReason.Kind.SNOW_COVERED, standingCm); atLeast(DriveLevel.WATCH)
        }
        // Falling rate: 5 cm/h overwhelms plows outright; 1.3 cm/h keeps them behind.
        if (snowCm >= 5) {
            reasons += DriveReason(DriveReason.Kind.HEAVY_RATE, snowCm); atLeast(DriveLevel.STAY_HOME)
        } else if (snowCm >= 1.3) {
            reasons += DriveReason(DriveReason.Kind.SNOW_FALLING, snowCm); atLeast(DriveLevel.POOR)
        } else if (snowCm > 0) {
            reasons += DriveReason(DriveReason.Kind.SNOW_FALLING, snowCm); atLeast(DriveLevel.CAUTION)
        }
        // Slush: snow falling into near-freezing air, or a warm deck under snow.
        if (snowCm > 0 && temp != null && temp in 0.0..2.0) {
            reasons += DriveReason(DriveReason.Kind.SLUSH, temp); atLeast(DriveLevel.CAUTION)
        }
        // Rain then freeze: wet road with the air about to be (or already) at/below freezing.
        // The old 1–2 °C gap let near-freezing rain through as "fine".
        if (liquid >= 0.1 && temp != null && temp <= 2.0) {
            reasons += DriveReason(DriveReason.Kind.FREEZE_AFTER_RAIN, temp); atLeast(DriveLevel.WATCH)
        } else if (liquid >= 0.1) {
            reasons += DriveReason(DriveReason.Kind.WET, liquid); atLeast(DriveLevel.GOOD)
        }
        // Blowing snow: wind over an existing pack cuts visibility and drifts roads shut.
        if (standingCm >= 2.5 && gust != null && gust >= 55) {
            reasons += DriveReason(DriveReason.Kind.BLOWING_SNOW, gust); atLeast(DriveLevel.POOR)
        } else if (standingCm >= 2.5 && gust != null && gust >= 40) {
            reasons += DriveReason(DriveReason.Kind.BLOWING_SNOW, gust); atLeast(DriveLevel.CAUTION)
        }
        return level to reasons
    }

    /** A one-line verdict for the card, mobile tone: strongest window first. */
    fun verdict(report: DriveReport): String? {
        if (report.hours.isEmpty()) return null
        val worst = report.windows.maxByOrNull { it.level.ordinal } ?: return null
        if (worst.level == DriveLevel.GOOD) return null
        return when (worst.level) {
            DriveLevel.WATCH -> "Slippery stretches around ${windowName(worst.name)}: leave more distance"
            DriveLevel.CAUTION -> "Plowable but slow around ${windowName(worst.name)}: allow extra time"
            DriveLevel.POOR -> "Poor roads ${windowName(worst.name).lowercase()}: avoid driving if you can"
            DriveLevel.STAY_HOME -> "Stay home if you can through ${windowName(worst.name).lowercase()}"
            DriveLevel.GOOD -> null
        }
    }

    private fun windowName(n: DriveWindow.Name) = when (n) {
        DriveWindow.Name.MORNING -> "the morning commute"
        DriveWindow.Name.EVENING -> "the evening commute"
        DriveWindow.Name.TONIGHT -> "tonight"
    }
}
