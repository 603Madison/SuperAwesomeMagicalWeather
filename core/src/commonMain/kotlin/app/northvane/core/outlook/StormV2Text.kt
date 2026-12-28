package app.northvane.core.outlook

import app.northvane.core.model.OutageLevel

/**
 * The wording for the storm-v2 surfaces (issue #26), kept in the shared core so the phone and
 * the web port read the SAME strings; web/src/lib/stormtext.ts mirrors this object line for line
 * and web/test/storm-v2.test.mjs asserts the mirror. Numbers are formatted by each platform's
 * unit formatter and substituted into these templates.
 */
object StormV2Text {

    /** Row titles for the two closure tiers. */
    const val CLOSURE_SCHOOL_TITLE = "School & work"
    const val CLOSURE_STORES_TITLE = "Stores & deliveries"

    /** Tier A: schools, government, offices. */
    fun schoolBand(band: ClosureBand) = when (band) {
        ClosureBand.NONE -> "Open"
        ClosureBand.POSSIBLE -> "Delays possible"
        ClosureBand.LIKELY -> "Likely delay or early release"
        ClosureBand.SHUT -> "Closures likely"
    }

    /** Tier B: grocery, big-box, fast food. */
    fun storesBand(band: ClosureBand) = when (band) {
        ClosureBand.NONE -> "Open as usual"
        ClosureBand.POSSIBLE -> "Some reduced hours"
        ClosureBand.LIKELY -> "Reduced hours likely, some closed"
        ClosureBand.SHUT -> "Many closed"
    }

    /**
     * Why a closure tier scored the way it did; one short line per factor. Reads the factor, not
     * just its kind (2026-12-28 review): the temperature line must say whether the commute
     * softened the event (a thaw) or raised it (deep cold), and black ice "likely" only when the
     * morning-ice estimate says LIKELY.
     */
    fun closureFactor(factor: ClosureFactor) = when (factor.kind) {
        ClosureFactor.Kind.SNOW_BY_COMMUTE -> "snow on the roads by the morning commute"
        ClosureFactor.Kind.SNOW_IN_COMMUTE -> "snow falling during the commute"
        ClosureFactor.Kind.BLACK_ICE -> blackIceLine(factor)
        ClosureFactor.Kind.ICE -> "ice glazing the roads"
        ClosureFactor.Kind.COMMUTE_TEMP ->
            if (bitterCold(factor)) "bitter cold keeping roads bad and buses grounded"
            else "a thawing commute softening the event"
        ClosureFactor.Kind.OVERNIGHT_PEAK -> "storm peaking while the plow queue builds"
        ClosureFactor.Kind.EARLY_END -> "storm finishing before dawn gives roads a head start"
        ClosureFactor.Kind.STORES_SNOW -> "deep snow blocking lots and deliveries"
        ClosureFactor.Kind.BACK_TO_BACK -> "back-to-back storm days: lots never fully cleared"
        ClosureFactor.Kind.OUTAGE -> "a likely ice-or-snow outage keeps staff and registers home"
    }

    /** Closures adds the temperature factor at <= -18 °C (raises) or >= -1 °C (softens). */
    private fun bitterCold(factor: ClosureFactor) = (factor.value ?: 0.0) <= -18.0

    private fun blackIceLine(factor: ClosureFactor) =
        if (factor.likelihood == app.northvane.core.model.Likelihood.LIKELY) "black ice likely on untreated roads"
        else "black ice possible on untreated roads"

    /** Drive-ability window names for the roll-up pills. */
    fun driveWindow(n: DriveWindow.Name) = when (n) {
        DriveWindow.Name.MORNING -> "Morning drive"
        DriveWindow.Name.EVENING -> "Evening drive"
        DriveWindow.Name.TONIGHT -> "Tonight"
    }

    /** One line under the drive strip, from the worst window. */
    fun driveVerdict(level: DriveLevel) = when (level) {
        DriveLevel.GOOD -> "Roads looking fine"
        DriveLevel.WATCH -> "Slippery stretches: leave more distance"
        DriveLevel.CAUTION -> "Plowable but slow: allow extra time"
        DriveLevel.POOR -> "Poor roads: avoid driving if you can"
        DriveLevel.STAY_HOME -> "Stay home if you can"
    }

    fun driveReason(kind: DriveReason.Kind) = when (kind) {
        DriveReason.Kind.ICE_ON_ROAD -> "ice glazing the road"
        DriveReason.Kind.SNOW_COVERED -> "snow-covered roads"
        DriveReason.Kind.SNOW_FALLING -> "snow falling faster than plows clear"
        DriveReason.Kind.HEAVY_RATE -> "snow falling too fast to drive"
        DriveReason.Kind.SLUSH -> "slush from snow into near-freezing air"
        DriveReason.Kind.FREEZE_AFTER_RAIN -> "wet roads freezing as temperatures drop"
        DriveReason.Kind.BLOWING_SNOW -> "wind blowing snow across the roads"
        DriveReason.Kind.DEEP_RECENT_SNOW -> "deep snow with more coming"
        DriveReason.Kind.WET -> "wet roads"
    }

    /** The storm card's trigger note (why the card appeared at all). */
    const val STORM_TRIGGER_TITLE = "Storm coming"

    /** Wind-persistence line: "Gusts over {thr}: {hours} h, {from}–{to}". Templates slot values in. */
    fun gustRun(thresholdLabel: String, hours: Int, from: String, to: String) =
        "Gusts over $thresholdLabel: $hours h, $from–$to"

    fun stormWindow(from: String, to: String) = "Storm window: $from → $to"

    /** Flood chip: level line under the "Flood risk" title. */
    fun floodLevel(level: OutageLevel) = when (level) {
        // 2026-12-28 review: this was "", so a Hydrologic Outlook (floor 25, the one product
        // that shows a LOW chip) rendered " · 25" on the phone and "Flood risk: " on Mini.
        OutageLevel.LOW -> "Flooding unlikely"
        OutageLevel.ELEVATED -> "Flooding possible"
        OutageLevel.HIGH -> "Flooding likely where water collects"
        OutageLevel.VERY_HIGH -> "Flooding expected: stay clear of low water"
    }

    fun floodReason(kind: FloodFactor.Kind) = when (kind) {
        FloodFactor.Kind.ALERT -> "a flood product is issued for the area"
        FloodFactor.Kind.RAIN_TOTAL -> "a heavy rain total for the day"
        FloodFactor.Kind.RAIN_RATE -> "rain falling faster than drains can take"
        FloodFactor.Kind.ANTECEDENT -> "the ground already full from last week's rain"
        FloodFactor.Kind.FROZEN_RUNOFF -> "frozen ground shedding rain instead of soaking it in"
        FloodFactor.Kind.RIVER_RISING -> "the nearby river climbing fast"
    }

    /**
     * Value-embedded reason lines for the day-expander panels, phrased like OutlookText.tip's
     * outage reasons ("Gusts to 44 mph") so every risk panel on the card reads alike.
     * Unit convention across the v2 models: snow factors carry CENTIMETRES of depth, rain/ice
     * millimetres, heights metres, speeds km/h, temperatures °C.
     */
    fun describeFlood(factor: FloodFactor, f: app.northvane.core.util.UnitFormatter): String = when (factor.kind) {
        FloodFactor.Kind.ALERT -> factor.detail ?: "a flood product is issued for the area"
        FloodFactor.Kind.RAIN_TOTAL -> "${f.precipitation(factor.value)} of rain for the day"
        FloodFactor.Kind.RAIN_RATE -> "${f.precipitation(factor.value)} an hour, past what drains can take"
        FloodFactor.Kind.ANTECEDENT -> "last week's ${f.precipitation(factor.value)} filled the ground"
        FloodFactor.Kind.FROZEN_RUNOFF -> "frozen ground sheds the rain instead of soaking it in"
        FloodFactor.Kind.RIVER_RISING -> "the river rose ${f.height(factor.value)} in six hours"
    }

    fun describeClosure(factor: ClosureFactor, f: app.northvane.core.util.UnitFormatter): String = when (factor.kind) {
        ClosureFactor.Kind.SNOW_BY_COMMUTE -> "${f.snow(cmToMm(factor.value))} on the roads by the morning commute"
        ClosureFactor.Kind.SNOW_IN_COMMUTE -> "${f.snow(cmToMm(factor.value))} falling during the commute"
        ClosureFactor.Kind.BLACK_ICE -> blackIceLine(factor)
        ClosureFactor.Kind.ICE -> "${f.precipitation(factor.value)} of ice glazing the roads"
        ClosureFactor.Kind.COMMUTE_TEMP ->
            if (bitterCold(factor)) "bitter cold on the commute (${f.temperature(factor.value)})"
            else "a thawing commute (${f.temperature(factor.value)})"
        ClosureFactor.Kind.OVERNIGHT_PEAK -> "storm peaking while the plow queue builds"
        ClosureFactor.Kind.EARLY_END -> "storm finishing before dawn gives roads a head start"
        ClosureFactor.Kind.STORES_SNOW -> "${f.snow(cmToMm(factor.value))} of snow in the lots"
        ClosureFactor.Kind.BACK_TO_BACK -> "back-to-back storm days: lots never fully cleared"
        ClosureFactor.Kind.OUTAGE -> "a likely ice-or-snow outage keeps staff and registers home"
    }

    /** Short rungs for panel TITLES ("Morning drive: Poor"); the sentence goes in the body. */
    fun driveRung(level: DriveLevel) = when (level) {
        DriveLevel.GOOD -> "Good"
        DriveLevel.WATCH -> "Watch"
        DriveLevel.CAUTION -> "Caution"
        DriveLevel.POOR -> "Poor"
        DriveLevel.STAY_HOME -> "Stay home"
    }

    fun describeDrive(reason: DriveReason, f: app.northvane.core.util.UnitFormatter): String = when (reason.kind) {
        DriveReason.Kind.ICE_ON_ROAD -> "${f.precipitation(reason.value)} of ice on the road"
        DriveReason.Kind.SNOW_COVERED -> "${f.snow(cmToMm(reason.value))} of snow on the roads"
        DriveReason.Kind.SNOW_FALLING -> "snow falling, about ${f.snow(cmToMm(reason.value))} an hour"
        DriveReason.Kind.HEAVY_RATE -> "snow at ${f.snow(cmToMm(reason.value))} an hour, faster than plows"
        DriveReason.Kind.SLUSH -> "slush, ${f.temperature(reason.value)} air"
        DriveReason.Kind.FREEZE_AFTER_RAIN -> "wet roads freezing, ${f.temperature(reason.value)}"
        DriveReason.Kind.BLOWING_SNOW -> "wind blowing snow, gusts ${f.windSpeed(reason.value)}"
        DriveReason.Kind.DEEP_RECENT_SNOW -> "${f.snow(cmToMm(reason.value))} on the ground with more coming"
        DriveReason.Kind.WET -> "wet roads"
    }

    private fun cmToMm(cm: Double?) = cm?.let { it * 10.0 }
}
