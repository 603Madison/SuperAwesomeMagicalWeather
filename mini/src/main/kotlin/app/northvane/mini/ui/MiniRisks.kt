package app.northvane.mini.ui

import app.northvane.core.model.Likelihood
import app.northvane.core.model.OutageLevel
import app.northvane.core.model.OutageRisk
import app.northvane.core.model.DailyForecast
import app.northvane.core.model.WeatherSnapshot
import app.northvane.core.outlook.ClosureBand
import app.northvane.core.outlook.Closures
import app.northvane.core.outlook.DriveAbility
import app.northvane.core.outlook.DriveLevel
import app.northvane.core.outlook.DriveWindow
import app.northvane.core.outlook.FloodRisk
import app.northvane.core.outlook.FloodRiskModel
import app.northvane.core.outlook.StormV2Text
import app.northvane.core.util.UnitFormatter
import app.northvane.core.time.*

/**
 * The risk verdicts, on the mini (2026-12-28 mini feature assessment). The full apps spent a
 * week calibrating these — outage, flood, closures, black ice, drive-ability — and every model
 * lives in core: `Outlooks.annotate` already runs it into the snapshot mini downloads, so
 * showing the verdicts costs zero extra bytes and can never drift from the phone/web numbers.
 * Mini is a feature-phone UI, so the integration is text: one hero line for the days ahead,
 * and full lines on the day detail screen. Visibility thresholds and wording are the main app's
 * (StormV2Text + the chip rules in shared StormV2.floodFor / Closures.visible).
 */
data class DayRisks(
    val outage: OutageRisk? = null,
    val flood: FloodRisk? = null,
    val school: ClosureBand? = null,
    val stores: ClosureBand? = null,
    val blackIce: Likelihood? = null,
    val drive: DriveLevel? = null,
) {
    val any: Boolean get() =
        outage != null || flood != null || school != null || stores != null || blackIce != null || drive != null
}

/** Same gates as the main app's storm chips: hasRisk, flood score >= 30 or an alert product,
 *  the closure VISIBLE_SCORE band, and the morning drive once roads reach CAUTION. */
fun dayRisks(snapshot: WeatherSnapshot, day: DailyForecast): DayRisks {
    // A cached snapshot with a zone this phone's tz database doesn't know must not crash the
    // composition that calls this (2026-12-28 review); same fallback as the rest of Mini.
    val zone = runCatching { ZoneId.of(snapshot.timeZoneId) }.getOrNull() ?: ZoneId.systemDefault()
    val hours = snapshot.hourly
    val outage = day.outageRisk?.takeIf { it.hasRisk }
    val flood = FloodRiskModel.estimate(day, hours, emptyList(), snapshot.alerts, zone, null)
        .takeIf { it.score >= 30 || it.alertEvent != null }
    val morning = day.morningIce
    val school = Closures.school(day, hours, morning, zone).takeIf { it.visible }?.band
    val adjacent = snapshot.daily.filter { it.date == day.date.plusDays(1) || it.date == day.date.minusDays(1) }
    val stores = Closures.stores(day, hours, adjacent, outage, morning, zone).takeIf { it.visible }?.band
    val ice = morning?.blackIce
    // The day's strip with the evening before's snow still on the roads (DriveAbility.forDay).
    val drive = DriveAbility.forDay(day.date, hours, zone)?.windows
        ?.firstOrNull { it.name == DriveWindow.Name.MORNING }
        ?.level?.takeIf { it >= DriveLevel.CAUTION }
    return DayRisks(outage, flood, school, stores, ice, drive)
}

/** One-line verdicts, main-app wording; for the day detail screen. */
fun riskLines(risks: DayRisks, f: UnitFormatter): List<String> = buildList {
    risks.outage?.let { add("Power outage: ${it.level.label}") }
    risks.flood?.let { add("Flood risk: ${StormV2Text.floodLevel(it.level)}") }
    risks.blackIce?.let { add(if (it == Likelihood.LIKELY) "Black ice likely on morning roads" else "Black ice possible on morning roads") }
    risks.school?.let { add("${StormV2Text.CLOSURE_SCHOOL_TITLE}: ${StormV2Text.schoolBand(it)}") }
    risks.stores?.let { add("${StormV2Text.CLOSURE_STORES_TITLE}: ${StormV2Text.storesBand(it)}") }
    risks.drive?.let { add("Morning drive: ${StormV2Text.driveVerdict(it)}") }
}

/** The hero's terse summary: "Risks: power High, flood High" — worst few first, capped short. */
fun riskSummaryLine(days: List<Pair<String, DayRisks>>): String? {
    val parts = buildList {
        for ((name, r) in days) {
            r.outage?.let { add("$name power ${it.level.label.lowercase()}") }
            r.flood?.takeIf { it.level >= OutageLevel.HIGH }?.let { add("$name flood ${it.level.label.lowercase()}") }
            r.school?.takeIf { it >= ClosureBand.LIKELY }?.let { add("$name school ${StormV2Text.schoolBand(it).lowercase()}") }
        }
    }
    return if (parts.isEmpty()) null else "Risks: ${parts.take(3).joinToString(", ")}"
}
