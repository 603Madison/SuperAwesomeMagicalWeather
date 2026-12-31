package app.northvane.weather.ui.home

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.northvane.core.model.DailyForecast
import app.northvane.core.model.HourlyForecast
import app.northvane.core.model.ObservedDay
import app.northvane.core.model.OutageRisk
import app.northvane.core.model.WeatherAlert
import app.northvane.core.model.WeatherCondition
import app.northvane.core.outlook.ClosureBand
import app.northvane.core.outlook.ClosureRisk
import app.northvane.core.outlook.Closures
import app.northvane.core.outlook.DriveAbility
import app.northvane.core.outlook.DriveLevel
import app.northvane.core.outlook.DriveReport
import app.northvane.core.outlook.DriveWindow
import app.northvane.core.outlook.FloodFactor
import app.northvane.core.outlook.FloodRisk
import app.northvane.core.outlook.FloodRiskModel
import app.northvane.core.outlook.PrecipKind
import app.northvane.core.outlook.StormSummary
import app.northvane.core.outlook.StormV2Text
import app.northvane.core.time.*
import app.northvane.core.util.UnitFormatter
import app.northvane.core.water.RiverGauge
import app.northvane.ui.WeatherIcon
import app.northvane.weather.ui.TimeFormat
import app.northvane.weather.ui.components.WeatherCard

/**
 * The storm cockpit (issue #26). When the hourly forecast says a real storm is coming, the
 * Today screen's quiet totals card upgrades to a window / timeline / totals / wind-persistence /
 * risk-chips layout. The thresholds, closure bands and road ladder all live in core
 * (Closures, DriveAbility, StormV2Text) so the phone and the web port agree; this file is the
 * mobile half: the 36 h scan plus Compose.
 */

/** Longest consecutive-hour stretch with gusts at or above [thresholdKph] within a scan window. */
data class GustRun(val thresholdKph: Int, val from: Instant, val to: Instant, val hours: Int)

/** Everything the v2 card renders, computed once per snapshot in [HomeScreen]. */
class StormV2View(
    val now: Instant,
    /** The hours to draw: the storm window itself, so a quiet lead-up doesn't pad the strip. */
    val strip: List<HourlyForecast>,
    /** First-to-last triggering hour, end-exclusive; null only in degenerate data. */
    val window: Pair<Instant, Instant>?,
    /** Longest gust runs at 40 and 64 km/h, strongest threshold last. */
    val gustRuns: List<GustRun>,
    val maxGustKph: Double?,
    /** The totals row's numerals: [StormV2.totals], the best-supported estimate (see Barrington note there). */
    val totals: StormV2Totals,
    /** The morning the risk chips speak for: outage, closures, roads. */
    val outage: OutageRisk?,
    val school: ClosureRisk?,
    val stores: ClosureRisk?,
    val drive: DriveReport?,
    /** That morning's flood risk, or null on a quiet week — see [StormV2.floodVisible]. */
    val flood: FloodRisk? = null,
)

/**
 * The storm card's per-feature switches (settings "In each day's details"): closures, the
 * drive-ability ladder and the flood chip each turn off on their own, and black ice only feeds
 * the closure rows while the black-ice feature is on.
 */
data class StormV2Toggles(
    val closures: Boolean = true,
    val drive: Boolean = true,
    val flood: Boolean = true,
    val morningIce: Boolean = true,
) {
    /** The morning-ice estimate the closure model may read for [day]. */
    fun ice(day: DailyForecast) = if (morningIce) day.morningIce else null
}

/** One day of the 7-day expander: what its morning does to doors, roads and water (issue #26). */
class MorningV2(val school: ClosureRisk?, val stores: ClosureRisk?, val drive: DriveWindow?, val flood: FloodRisk? = null)

/**
 * The cockpit's totals numerals (rain/snow/ice, mm): per hazard the event's best estimate from
 * [StormV2.totals] — the gridpoint event total, or the days' prose-backed amounts when the grid
 * is silent.
 */
data class StormV2Totals(val rainMm: Double, val snowMm: Double, val iceMm: Double)

/**
 * The 36 h scan behind the v2 card (issue #26): a storm is "coming" when the scan's totals reach
 * the issue's thresholds (2 in snow, 0.5 in liquid, 0.1 in ice) or a single hour gusts at 40 mph
 * — same numbers the web strip reads, restated here for the UI so the trigger stays one place.
 */
object StormV2 {
    const val SNOW_MM = 50.0       // 5 cm (2 in) of snow in the window
    const val LIQUID_MM = 12.7     // 0.5 in of liquid
    const val ICE_MM = 2.5         // 0.1 in of ice
    const val GUST_KPH = 64.0      // 40 mph gust
    const val SLOW_GUST_KPH = 40   // 25 mph, the wind-persistence floor
    const val SCAN_HOURS = 36

    /** Flood chip floor: below this score, with no flood product out, the week is quiet —
     *  the chip stays hidden, same as the web's cockpit will do (30 matches the core's
     *  ELEVATED rung after the 2026-12-26 recalibration). */
    const val FLOOD_CHIP_SCORE = 30

    /** A gauge farther than this says little about the water here (TideOutlook.NEARBY_KM's rule). */
    const val FLOOD_GAUGE_MAX_KM = 15.0

    /** USGS reports height in feet; the flood model reads metres. */
    private const val M_PER_FT = 0.3048

    /** Hours whose end is still inside the next [SCAN_HOURS] h, in time order. */
    fun window(hours: List<HourlyForecast>, now: Instant): List<HourlyForecast> = hours
        .filter { it.time.plusSeconds(3600) > now && it.time < now.plusSeconds(SCAN_HOURS * 3600L) }
        .sortedBy { it.time }

    /** A storm is coming when the window totals or a single gust reach the thresholds. */
    fun coming(hours: List<HourlyForecast>): Boolean = hours.sumOf { it.snowMm ?: 0.0 } >= SNOW_MM ||
        hours.sumOf { it.precipitationMm ?: 0.0 } >= LIQUID_MM ||
        hours.sumOf { it.iceMm ?: 0.0 } >= ICE_MM ||
        hours.any { (it.windGustKph ?: 0.0) >= GUST_KPH }

    /**
     * First-to-last triggering hour: an hour counts when it puts down any snow or ice, rains at
     * least a millimetre, or gusts at 40 km/h — web/src/lib/storm.ts's stormSpan, mirrored hour
     * for hour (issue #26's one-logic rule). A steady snow event therefore spans its whole band,
     * not just its extremes. End-exclusive.
     */
    fun windowLine(hours: List<HourlyForecast>): Pair<Instant, Instant>? {
        val marked = hours.filter {
            (it.snowMm ?: 0.0) > 0.0 || (it.iceMm ?: 0.0) > 0.0 ||
                (it.precipitationMm ?: 0.0) >= 1.0 || (it.windGustKph ?: 0.0) >= SLOW_GUST_KPH
        }
        val first = marked.firstOrNull()?.time ?: return null
        return first to marked.last().time.plusSeconds(3600)
    }

    /** The longest run of consecutive hours with gusts >= [thresholdKph]; null when there are none. */
    fun gustRun(hours: List<HourlyForecast>, thresholdKph: Int): GustRun? {
        var best: GustRun? = null
        var start = 0
        for (i in hours.indices) {
            if ((hours[i].windGustKph ?: 0.0) < thresholdKph) {
                best = longer(best, runOf(hours, start, i - 1, thresholdKph))
                start = i + 1
            }
        }
        return longer(best, runOf(hours, start, hours.lastIndex, thresholdKph))
    }

    private fun runOf(hours: List<HourlyForecast>, from: Int, to: Int, thresholdKph: Int): GustRun? =
        if (to < from) null
        else GustRun(thresholdKph, hours[from].time, hours[to].time.plusSeconds(3600), to - from + 1)

    private fun longer(a: GustRun?, b: GustRun?): GustRun? = when {
        a == null -> b
        b == null -> a
        b.hours > a.hours -> b
        else -> a // ties keep the earlier run
    }

    /**
     * The flood chip's visibility rule, in one place for the chip row and the morning dots:
     * show only when score >= [FLOOD_CHIP_SCORE] OR an alert product drove the answer — quiet
     * weeks show nothing, same as the web will. A product below the floor (a Hydrologic Outlook,
     * 25) shows a LOW chip, which StormV2Text.floodLevel words as "Flooding unlikely".
     */
    fun floodVisible(risk: FloodRisk): Boolean = risk.score >= FLOOD_CHIP_SCORE || risk.alertEvent != null

    /** Estimate the day's [FloodRisk] with the chip rule applied: null when there is no story. */
    fun floodFor(
        day: DailyForecast,
        hours: List<HourlyForecast>,
        history: List<ObservedDay>,
        alerts: List<WeatherAlert>,
        zone: ZoneId,
        riverChange6hM: Double?,
    ): FloodRisk? =
        // The model self-guards thin history (<4 prior days stay silent), so callers can pass
        // whatever ACIS history is cached.
        FloodRiskModel.estimate(day, hours, history, alerts, zone, riverChange6hM).takeIf { floodVisible(it) }

    /**
     * The [riverChange6hM] the flood model reads: the 6-hour stage change, in metres, of the
     * nearest gauge within [maxKm] — a farther one says little about the water here. Null when
     * river data is off, the nearest gauge is too far, or it reports no change.
     */
    fun riverChange6hM(gauges: List<RiverGauge>, maxKm: Double = FLOOD_GAUGE_MAX_KM): Double? =
        gauges.filter { it.distanceKm <= maxKm }.minByOrNull { it.distanceKm }
            ?.heightChangeFt?.let { it * M_PER_FT }

    /**
     * The totals row's numerals, per hazard the better-supported figure: the [StormSummary]'s
     * hourly event total when the gridpoint series says anything for that hazard, otherwise the
     * sum of the DAILY entries for the storm's covered days. WHY (Barrington NH, 2026-12-23):
     * NWS gridpoint quantitativePrecipitation can be null or zeroed while the period text
     * promises "rainfall amounts between 1 and 2 inches possible" — core fills the daily entries
     * from that prose (GridData.enrichFromText), but StormTotals.fromHours still sums the silent
     * hourly series, so the cockpit read 0. 2026-12-28 review: this used to be max(hourly, daily),
     * which made the "best estimate" an upper bound — the daily entries cover whole 06:00–06:00
     * days (rain outside the event included) and, until the same review, prose ranges at their
     * high end. When the grid has numbers for the event itself, those are the estimate. Rain
     * skips snow-bearing days, the same split StormTotals.fromDays makes (2.5 mm of depth); the
     * strip and wind meter keep the raw hourly shape. web/src/lib/storm.ts stormWatch must
     * mirror this rule.
     */
    fun totals(storm: StormSummary, daily: List<DailyForecast>): StormV2Totals {
        val covered = storm.days.mapNotNull { date -> daily.firstOrNull { it.date == date } }
        fun pick(hourly: Double, fromDays: Double) = if (hourly > 0.0) hourly else fromDays
        val rain = pick(storm.rainMm, covered.filter { (it.snowMm ?: 0.0) < 2.5 }.sumOf { it.precipitationMm ?: 0.0 })
        val snow = pick(storm.snowMm, covered.sumOf { it.snowMm ?: 0.0 })
        val ice = pick(storm.iceMm, covered.sumOf { it.iceMm ?: 0.0 })
        return StormV2Totals(rain, snow, ice)
    }

    /** The v2 card's data, or null when no storm is coming (the card stays the quiet totals). */
    fun view(
        hourly: List<HourlyForecast>,
        daily: List<DailyForecast>,
        storm: StormSummary,
        zone: ZoneId,
        now: Instant,
        showOutage: Boolean,
        history: List<ObservedDay> = emptyList(),
        alerts: List<WeatherAlert> = emptyList(),
        riverChange6hM: Double? = null,
        toggles: StormV2Toggles = StormV2Toggles(),
    ): StormV2View? {
        val hours = window(hourly, now)
        if (hours.isEmpty() || !coming(hours)) return null
        val line = windowLine(hours)
        val strip = line?.let { (from, to) -> hours.filter { !it.time.isBefore(from) && it.time.isBefore(to) } } ?: hours
        // Closures and drive answer a MORNING question, so they speak for the next morning the
        // storm affects: the first storm day after today, or the storm's own day when the event
        // is fully today. Outage and flood are not morning questions — the totals strip above
        // grades the whole event, and grading their chips off one morning alone let the card
        // display "Elevated" while the day panel above said "Very high" (Portsmouth NH, the
        // 2026-12-24 Flood Watch: 2.58 in Thursday, a milder Friday inside the same window).
        // They now grade the storm's worst REMAINING day, so a chip can never sit below a panel
        // of a day the same card is totals-ing.
        val today = now.atZone(zone).toLocalDate()
        val dayDate = storm.days.filter { it > today }.minOrNull() ?: storm.days.maxOrNull() ?: today
        val day = daily.firstOrNull { it.date == dayDate }
        val riskDays = storm.days.filter { !it.isBefore(today) }
            .mapNotNull { d -> daily.firstOrNull { it.date == d } }
            .ifEmpty { listOfNotNull(day) }
        val outage = if (showOutage) riskDays
            .mapNotNull { d -> d.outageRisk?.takeIf { r -> r.hasRisk } }
            .maxWithOrNull(compareBy({ it.level }, { it.score })) else null
        val school = day?.takeIf { toggles.closures }?.let { Closures.school(it, hourly, toggles.ice(it), zone).takeIf { r -> r.visible } }
        val stores = day?.takeIf { toggles.closures }?.let { d ->
            val adjacent = daily.filter { it.date == dayDate.plusDays(1) || it.date == dayDate.minusDays(1) }
            Closures.stores(d, hourly, adjacent, d.outageRisk, toggles.ice(d), zone).takeIf { r -> r.visible }
        }
        // The day's strip, its snow ledger seeded from 18:00 the evening before (forDay), like
        // the closure rows beside it: an evening dump must not read "Roads looking fine".
        val drive = day?.takeIf { toggles.drive }?.let { DriveAbility.forDay(dayDate, hourly, zone) }
        val flood = if (!toggles.flood) null else riskDays
            .mapNotNull { floodFor(it, hourly, history, alerts, zone, riverChange6hM.takeIf { _ -> it.date == today }) }
            .maxWithOrNull(compareBy({ it.level }, { it.score }))
        return StormV2View(
            now = now,
            strip = strip,
            window = line,
            gustRuns = listOfNotNull(gustRun(hours, SLOW_GUST_KPH), gustRun(hours, GUST_KPH.toInt())),
            maxGustKph = hours.maxOfOrNull { it.windGustKph ?: 0.0 }?.takeIf { it > 0 },
            totals = totals(storm, daily),
            outage = outage,
            school = school,
            stores = stores,
            drive = drive,
            flood = flood,
        )
    }

    /**
     * Notable mornings for the 7-day expander: closures worth a line (visible), a commute
     * the roads made at least "caution", and flood days under the chip rule. Days with
     * nothing to say are absent. Cheap enough to run for every forecast day (a scan of the
     * hours per day).
     */
    fun mornings(
        daily: List<DailyForecast>,
        hourly: List<HourlyForecast>,
        zone: ZoneId,
        history: List<ObservedDay> = emptyList(),
        alerts: List<WeatherAlert> = emptyList(),
        riverChange6hM: Double? = null,
        /** The gauge's 6 h change is a NOW reading: it speaks for this day only. */
        today: LocalDate? = null,
        toggles: StormV2Toggles = StormV2Toggles(),
    ): Map<LocalDate, MorningV2> =
        daily.mapNotNull { day ->
            val school = if (!toggles.closures) null else Closures.school(day, hourly, toggles.ice(day), zone).takeIf { it.visible }
            val adjacent = daily.filter { it != day && (it.date == day.date.plusDays(1) || it.date == day.date.minusDays(1)) }
            val stores = if (!toggles.closures) null else
                Closures.stores(day, hourly, adjacent, day.outageRisk, toggles.ice(day), zone).takeIf { it.visible }
            val drive = if (!toggles.drive) null else DriveAbility.forDay(day.date, hourly, zone)
                ?.windows?.firstOrNull { it.name == DriveWindow.Name.MORNING }
                ?.takeIf { it.level >= DriveLevel.CAUTION }
            // 2026-12-28 review: the river's 6 h change used to raise every forecast day.
            val flood = if (!toggles.flood) null else
                floodFor(day, hourly, history, alerts, zone, riverChange6hM.takeIf { day.date == today })
            if (school == null && stores == null && drive == null && flood == null) null else day.date to MorningV2(school, stores, drive, flood)
        }.toMap()
}

// The timeline's hazard colors: the ui/ WeatherIcon palette (Flake, Drop, Mist), kept as the
// storm's own bars rather than the icon's fills (issue #26).
private val StormSnowBar = Color(0xFFBFE0FF)
private val StormRainBar = Color(0xFF4A9BEF)
private val StormIceBar = Color(0xFFAAB6C6)

internal fun closureColor(band: ClosureBand): Color = when (band) {
    ClosureBand.NONE -> Color.Transparent
    ClosureBand.POSSIBLE -> Color(0xFFE0A800)
    ClosureBand.LIKELY -> Color(0xFFEF6C00)
    ClosureBand.SHUT -> Color(0xFFD32F2F)
}

internal fun driveColor(level: DriveLevel): Color = when (level) {
    DriveLevel.GOOD -> Color(0xFF4CAF7A)
    DriveLevel.WATCH -> Color(0xFFE0A800)
    DriveLevel.CAUTION -> Color(0xFF64B5F6) // the issue's slush blue: bad, but not a warning color
    DriveLevel.POOR -> Color(0xFFEF6C00)
    DriveLevel.STAY_HOME -> Color(0xFFD32F2F)
}

private fun gustRunColor(thresholdKph: Int): Color =
    if (thresholdKph >= StormV2.GUST_KPH.toInt()) Color(0xFFEF6C00) else Color(0xFFE0A800)

/**
 * The storm cockpit card: [StormSection]'s replacement while a storm is coming (issue #26).
 * Visual-first: window line, intensity strip, big totals, wind persistence, then risk chips.
 */
@Composable
internal fun StormCard2(storm: StormSummary, v: StormV2View, f: UnitFormatter, time: TimeFormat) {
    var openChip by rememberSaveable(storm.title) { mutableStateOf<String?>(null) }
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    WeatherCard(StormV2Text.STORM_TRIGGER_TITLE) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            WeatherIcon(
                when (storm.kind) {
                    PrecipKind.SNOW -> WeatherCondition.SNOW
                    PrecipKind.MIX -> WeatherCondition.FREEZING_RAIN
                    PrecipKind.RAIN -> WeatherCondition.HEAVY_RAIN
                },
                isDay = true, size = 36.dp,
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    storm.alert ?: storm.title,
                    style = MaterialTheme.typography.titleMedium,
                    color = if (storm.alert != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
                v.window?.let { (from, to) ->
                    // The web's countdown headline, phone voice (2026-12-28): how long until it starts.
                    val inH = (from.toEpochMilliseconds() - v.now.toEpochMilliseconds()) / 3_600_000L
                    val lead = if (inH in 1..40) " · in ${inH} h" else ""
                    Text(StormV2Text.stormWindow(time.smart(from), time.smart(to)) + lead, style = MaterialTheme.typography.bodyMedium, color = secondary)
                }
            }
        }
        StormTimeline(v, f, time)
        StormTotalsRow(v, f)
        StormWindMeter(v, f, time)
        StormRiskChips(v, openChip, onToggle = { key -> openChip = if (openChip == key) null else key }, f)
        Note("Totals from the NWS forecast; they change as the storm nears.", modifier = Modifier.padding(top = 6.dp))
    }
}

/**
 * Per-hour stacked bars with the continuous gust curve above them, the web StormCurve's shape
 * shrunk to phone width (owner 2026-12-28: "work on an updated storm tracker for the mobile
 * app — the web one looks pretty damn good"). Where the web gets hover, the phone gets tap:
 * one tap picks an hour (highlighted, exact numbers captioned below), a tap on it clears. The
 * legend names the units; the corners print each series' peak — the same no-guessing rule.
 */
@Composable
private fun StormTimeline(v: StormV2View, f: UnitFormatter, time: TimeFormat) {
    if (v.strip.isEmpty()) return
    val hours = v.strip
    var picked by rememberSaveable(v.now.toEpochMilliseconds()) { mutableStateOf<Int?>(null) }
    // Each hazard scales to its own strongest hour (the phone's rule, kept); the gust curve to
    // the window max floored at the slow-gust threshold so calm nights still draw a readable line.
    val maxSnow = hours.maxOfOrNull { it.snowMm ?: 0.0 } ?: 0.0
    val maxRain = hours.maxOfOrNull { rainOf(it) } ?: 0.0
    val maxIce = hours.maxOfOrNull { it.iceMm ?: 0.0 } ?: 0.0
    // The real peak for the corner label; the curve's scale only is floored (2026-12-28 review:
    // the corner used to print the 40 km/h floor as if it were the storm's gust).
    val peakGust = hours.maxOfOrNull { it.windGustKph ?: 0.0 } ?: 0.0
    val maxGust = peakGust.coerceAtLeast(40.0)
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    val pickColor = MaterialTheme.colorScheme.primary
    val gustColor = Color(0xFFF97316)
    val firstMs = hours.first().time.toEpochMilliseconds()
    val lastMs = hours.last().time.toEpochMilliseconds() + 3_600_000L
    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        Box(Modifier.fillMaxWidth().height(88.dp)) {
            Canvas(Modifier.fillMaxWidth().height(88.dp).pointerInput(hours.size) {
                detectTapGestures { off ->
                    val i = ((off.x / size.width) * hours.size).toInt().coerceIn(0, hours.lastIndex)
                    picked = if (picked == i) null else i
                }
            }) {
                val n = hours.size
                val col = size.width / n
                val bottom = size.height - 3.dp.toPx()
                val barZone = size.height * 0.62f // bars live in the lower band
                val gustZoneTop = size.height * 0.08f
                picked?.takeIf { it in hours.indices }?.let { i ->
                    drawRect(pickColor.copy(alpha = 0.10f),
                        androidx.compose.ui.geometry.Offset(i * col, 0f),
                        androidx.compose.ui.geometry.Size(col, size.height))
                }
                fun seg(value: Double, max: Double): Float {
                    if (value <= 0.0 || max <= 0.0) return 0f
                    return (value / max).coerceIn(0.06, 1.0).toFloat() * barZone
                }
                val gust = androidx.compose.ui.graphics.Path()
                hours.forEachIndexed { i, h ->
                    val x = i * col + col * 0.18f
                    val w = col * 0.64f
                    // stack: snow on top, ice middle, rain base — drawn bottom-up like the web's y cursor
                    val rainH = seg(rainOf(h), maxRain)
                    val iceH = seg(h.iceMm ?: 0.0, maxIce)
                    val snowH = seg(h.snowMm ?: 0.0, maxSnow)
                    var y = bottom
                    if (rainH > 0f) { y -= rainH; drawRect(StormRainBar, androidx.compose.ui.geometry.Offset(x, y), androidx.compose.ui.geometry.Size(w, rainH)) }
                    if (iceH > 0f) { y -= iceH; drawRect(StormIceBar, androidx.compose.ui.geometry.Offset(x, y), androidx.compose.ui.geometry.Size(w, iceH)) }
                    if (snowH > 0f) { y -= snowH; drawRect(StormSnowBar, androidx.compose.ui.geometry.Offset(x, y), androidx.compose.ui.geometry.Size(w, snowH)) }
                    val gy = gustZoneTop + (1f - ((h.windGustKph ?: 0.0) / maxGust).toFloat().coerceIn(0f, 1f)) * (bottom * 0.42f)
                    val cxp = i * col + col / 2f
                    if (i == 0) gust.moveTo(cxp, gy) else gust.lineTo(cxp, gy)
                }
                drawPath(gust, gustColor, style = Stroke(width = 2.dp.toPx()))
                val nowFrac = (v.now.toEpochMilliseconds() - firstMs).toDouble() / (lastMs - firstMs)
                if (nowFrac in 0.0..1.0) drawLine(
                    pickColor.copy(alpha = 0.6f),
                    androidx.compose.ui.geometry.Offset(nowFrac.toFloat() * size.width, 0f),
                    androidx.compose.ui.geometry.Offset(nowFrac.toFloat() * size.width, size.height),
                    strokeWidth = 1.5.dp.toPx(),
                )
            }
            // Each bar series scales to its own peak, so the corner names each peak in its own
            // measure: snow as depth, rain/ice as liquid (f.snow / f.precipitation carry the unit).
            peakRateLabel(maxSnow, maxRain, maxIce, f)?.let {
                Text(it, style = MaterialTheme.typography.labelSmall, color = secondary, modifier = Modifier.align(Alignment.TopStart))
            }
            if (peakGust > 0) Text("gusts ${f.windSpeed(peakGust)}", style = MaterialTheme.typography.labelSmall,
                color = gustColor, modifier = Modifier.align(Alignment.TopEnd))
        }
        // Three hour anchors (start / middle / end) — the web labels every sixth column; at
        // phone width three keep the strip honest without crowding it.
        Row(Modifier.fillMaxWidth().padding(top = 2.dp)) {
            Text(time.hour(hours.first().time), style = MaterialTheme.typography.labelSmall, color = secondary)
            Spacer(Modifier.weight(1f))
            Text(time.hour(hours[hours.size / 2].time), style = MaterialTheme.typography.labelSmall, color = secondary)
            Spacer(Modifier.weight(1f))
            Text(time.hour(hours.last().time), style = MaterialTheme.typography.labelSmall, color = secondary)
        }
        Row(Modifier.padding(top = 3.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val parts = listOfNotNull(
                if (maxSnow > 0) "snow" to StormSnowBar else null,
                if (maxRain > 0) "rain" to StormRainBar else null,
                if (maxIce > 0) "ice" to StormIceBar else null,
                "gusts" to gustColor,
            )
            parts.forEach { (label, color) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(color))
                    Spacer(Modifier.width(4.dp))
                    Text(label, style = MaterialTheme.typography.labelSmall, color = secondary)
                }
            }
            Text("· tap for an hour's detail", style = MaterialTheme.typography.labelSmall, color = secondary)
        }
        picked?.let { i ->
            hours.getOrNull(i)?.let { h ->
                val parts = listOfNotNull(
                    time.hour(h.time),
                    (h.snowMm ?: 0.0).takeIf { it >= 0.1 }?.let { "snow ${f.snow(it)}" },
                    (h.iceMm ?: 0.0).takeIf { it >= 0.05 }?.let { "ice ${f.precipitation(it)}" },
                    rainOf(h).takeIf { it > 0.0 }?.let { "rain ${f.precipitation(it)}" },
                    h.windGustKph?.let { "gusts ${f.windSpeed(it)}" },
                )
                Text(parts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = secondary,
                    modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

/**
 * The timeline's corner caption: the heaviest hour of each bar series, in its own measure —
 * "snow 1.2 in/h · rain 0.40 in/h". Snow is depth and rain/ice are liquid, so they are never
 * folded into one number. Null when the strip is dry.
 */
internal fun peakRateLabel(maxSnowMm: Double, maxRainMm: Double, maxIceMm: Double, f: UnitFormatter): String? = listOfNotNull(
    maxSnowMm.takeIf { it > 0 }?.let { "snow ${f.snow(it)}/h" },
    maxRainMm.takeIf { it > 0 }?.let { "rain ${f.precipitation(it)}/h" },
    maxIceMm.takeIf { it > 0 }?.let { "ice ${f.precipitation(it)}/h" },
).takeIf { it.isNotEmpty() }?.joinToString(" · ")

/** Rain as liquid not already counted in the snow or ice bars, like [StormTotals]'s rain split. */
private fun rainOf(h: HourlyForecast): Double {
    val snow = h.snowMm ?: 0.0
    val ice = h.iceMm ?: 0.0
    return if (snow >= 0.5 || ice >= 0.05) 0.0 else h.precipitationMm ?: 0.0
}

private fun barHeight(value: Double, max: Double): Dp =
    if (value <= 0.0 || max <= 0.0) 0.dp else (value / max * 22.0).coerceIn(1.5, 22.0).dp

@Composable
private fun Bar(height: Dp, color: Color) =
    Box(Modifier.width(14.dp).height(height).clip(RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)).background(color))

/** Big numerals with units, one per hazard that adds up — the [StormV2.totals] best estimate
 *  (the days' prose-backed amounts when the grid is silent). */
@Composable
private fun StormTotalsRow(v: StormV2View, f: UnitFormatter) {
    val totals = v.totals
    val items = listOfNotNull(
        totals.snowMm.takeIf { it >= 1.0 }?.let { "Snow" to f.snow(it) },
        totals.rainMm.takeIf { it >= 0.5 }?.let { "Rain" to f.precipitation(it) },
        totals.iceMm.takeIf { it >= 0.1 }?.let { "Ice" to f.precipitation(it) },
        v.maxGustKph?.let { "Gusts" to f.windSpeed(it) },
    )
    if (items.isEmpty()) return
    Row(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        items.forEach { (label, value) ->
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(value.substringBeforeLast(' '), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                Text("$label ${value.substringAfterLast(' ', "")}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/** The wind-persistence meter: a segment per hour the gusts stayed over 40 and over 64 km/h. */
@Composable
private fun StormWindMeter(v: StormV2View, f: UnitFormatter, time: TimeFormat) {
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    v.gustRuns.forEach { run ->
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                repeat(run.hours.coerceAtMost(16)) {
                    Box(Modifier.width(10.dp).height(8.dp).clip(RoundedCornerShape(2.dp)).background(gustRunColor(run.thresholdKph)))
                }
            }
            if (run.hours >= 2) {
                Spacer(Modifier.width(8.dp))
                // Below 2 h it's a gust, not a run; the bar alone carries it (issue #26).
                Text(
                    StormV2Text.gustRun(f.windSpeed(run.thresholdKph.toDouble()), run.hours, time.hour(run.from), time.hour(run.to)),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondary,
                )
            }
        }
    }
}

private class RiskChipUi(
    val key: String,
    val title: String,
    val band: String,
    val color: Color,
    val why: List<String>,
    /** The model's 0–100, shown on the chip like the web meters (drive has none). */
    val score: Int? = null,
)

/** The risk chips row: outage, flood, closures, drive-ability; a tapped chip expands its why-list. */
@Composable
private fun StormRiskChips(v: StormV2View, open: String?, onToggle: (String) -> Unit, f: UnitFormatter) {
    val worstDrive = v.drive?.windows?.maxByOrNull { it.level.ordinal }?.takeIf { it.level != DriveLevel.GOOD }
    val chips = buildList {
        v.outage?.let {
            add(RiskChipUi("outage", "Power outage", it.level.label, outageColor(it.level), it.factors.map { x -> describe(x, f) }, it.score))
        }
        // Flood risk sits right behind the outage chip on the same four-level ladder (and reuses
        // the outage colors). Visibility rule (applied in StormV2.floodFor): show only when
        // score >= 30 OR alertEvent != null — quiet weeks show nothing, same as the web will.
        v.flood?.let {
            add(RiskChipUi("flood", "Flood risk", StormV2Text.floodLevel(it.level), outageColor(it.level), it.factors.map { x -> describeFlood(x, f) }, it.score))
        }
        v.school?.let {
            add(RiskChipUi("school", StormV2Text.CLOSURE_SCHOOL_TITLE, StormV2Text.schoolBand(it.band), closureColor(it.band), it.factors.map { x -> StormV2Text.closureFactor(x) }, it.score))
        }
        v.stores?.let {
            add(RiskChipUi("stores", StormV2Text.CLOSURE_STORES_TITLE, StormV2Text.storesBand(it.band), closureColor(it.band), it.factors.map { x -> StormV2Text.closureFactor(x) }, it.score))
        }
        worstDrive?.let {
            add(
                RiskChipUi(
                    "drive",
                    StormV2Text.driveWindow(it.name),
                    StormV2Text.driveVerdict(it.level),
                    driveColor(it.level),
                    it.reasons.map { x -> StormV2Text.driveReason(x.kind) },
                ),
            )
        }
    }
    if (chips.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(top = 10.dp).animateContentSize()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            chips.forEach { chip ->
                Surface(onClick = { onToggle(chip.key) }, shape = RoundedCornerShape(14.dp), color = chip.color.copy(alpha = if (open == chip.key) 0.24f else 0.12f)) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(9.dp).clip(CircleShape).background(chip.color))
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text(chip.title, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(chip.band + (chip.score?.let { " · $it" } ?: ""), style = MaterialTheme.typography.titleSmall, color = if (chip.color == Color.Transparent) MaterialTheme.colorScheme.onSurface else chip.color, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
        chips.firstOrNull { it.key == open }?.let { chip ->
            Column(Modifier.padding(top = 8.dp)) {
                chip.why.take(5).forEach { line ->
                    Row(Modifier.padding(vertical = 2.dp)) {
                        Text("•", style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.width(6.dp))
                        Text(line, style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (chip.why.isEmpty()) Text("Nothing significant behind this one.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

/**
 * The flood chip's why-line: [StormV2Text.floodReason] with its value in front, unit-formatted
 * like [describe] does for the outage chip. The alert kind quotes the event (FloodRisk says the
 * chips quote it); the river value comes out in m/6h, the rain values in mm.
 */
internal fun describeFlood(factor: FloodFactor, f: UnitFormatter): String {
    val reason = StormV2Text.floodReason(factor.kind)
    val value = when (factor.kind) {
        FloodFactor.Kind.ALERT -> factor.detail
        FloodFactor.Kind.RAIN_TOTAL -> f.precipitation(factor.value)
        FloodFactor.Kind.RAIN_RATE -> factor.value?.let { "${f.precipitation(it)}/h" }
        FloodFactor.Kind.ANTECEDENT -> f.precipitation(factor.value)
        FloodFactor.Kind.FROZEN_RUNOFF -> f.temperature(factor.value)
        FloodFactor.Kind.RIVER_RISING -> factor.value?.let { "${f.height(it)} in 6 h" }
    }
    return if (value == null) reason else "$value — $reason"
}

/** One morning-expander risk panel: the shell data rendered by ForecastSections.RiskPanel. */
internal class MorningPanel(val color: Color, val icon: @Composable () -> Unit, val title: String, val body: String)

/**
 * The 7-day expander's storm-v2 rows (issue #26): the morning's doors, roads and water. One
 * design (owner request 2026-12-23): every row is the same RiskPanel the power-outage card
 * uses — tinted surface, colored icon+title, dot-joined value-embedded reasons from
 * StormV2Text — so flood no longer reads as a bare bullet beside a proper card.
 */
@Composable
internal fun MorningV2Rows(morning: MorningV2?, f: UnitFormatter) {
    morning ?: return
    val panels = buildList<MorningPanel> {
        morning.flood?.let { risk ->
            val color = outageColor(risk.level) // same four-rung ladder and colors as the outage card
            add(MorningPanel(color, { WaveGlyph(color, Modifier.size(16.dp)) }, "Flood risk: ${risk.level.label}",
                risk.factors.take(4).map { StormV2Text.describeFlood(it, f) }.joinToString(" · ")))
        }
        morning.school?.let { tier ->
            val color = closureColor(tier.band)
            add(MorningPanel(color, { HouseGlyph(color, Modifier.size(16.dp)) }, "${StormV2Text.CLOSURE_SCHOOL_TITLE}: ${StormV2Text.schoolBand(tier.band)}",
                tier.factors.take(3).map { StormV2Text.describeClosure(it, f) }.joinToString(" · ")))
        }
        morning.stores?.let { tier ->
            val color = closureColor(tier.band)
            add(MorningPanel(color, { CartGlyph(color, Modifier.size(16.dp)) }, "${StormV2Text.CLOSURE_STORES_TITLE}: ${StormV2Text.storesBand(tier.band)}",
                tier.factors.take(3).map { StormV2Text.describeClosure(it, f) }.joinToString(" · ")))
        }
        morning.drive?.let { window ->
            val color = driveColor(window.level)
            val reasons = window.reasons.take(3).map { StormV2Text.describeDrive(it, f) }
            val body = (listOf(StormV2Text.driveVerdict(window.level)) + reasons).joinToString(" · ")
            add(MorningPanel(color, { WheelGlyph(color, Modifier.size(16.dp)) }, "${StormV2Text.driveWindow(window.name)}: ${StormV2Text.driveRung(window.level)}", body))
        }
    }
    if (panels.isEmpty()) return
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        panels.forEach { RiskPanel(it.color, it.icon, it.title, it.body) }
    }
}

/** Two swell strokes: the flood/water glyph, ui/WeatherIcon's mist-line idiom in blue. */
@Composable
internal fun WaveGlyph(color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        val stroke = strokeWidthPx(w)
        val path = androidx.compose.ui.graphics.Path()
        val trough = center.y + stroke / 2
        path.moveTo(0f, trough)
        path.cubicTo(w * 0.25f, trough - w * 0.22f, w * 0.35f, trough - w * 0.22f, w * 0.5f, trough)
        path.cubicTo(w * 0.65f, trough + w * 0.10f, w * 0.80f, trough + w * 0.10f, w, trough)
        drawPath(path, color, style = Stroke(width = stroke))
        val crest = center.y - w * 0.18f
        val upper = androidx.compose.ui.graphics.Path()
        upper.moveTo(w * 0.15f, crest)
        upper.cubicTo(w * 0.35f, crest - w * 0.20f, w * 0.60f, crest - w * 0.20f, w * 0.85f, crest)
        drawPath(upper, color, style = Stroke(width = stroke))
    }
}

private fun strokeWidthPx(w: Float) = (w * 0.09f).coerceAtLeast(1.5f)

/** A gable-roof house: schools and offices. */
@Composable
internal fun HouseGlyph(color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.08f, size.height * 0.62f),
            androidx.compose.ui.geometry.Offset(w * 0.92f, size.height * 0.62f), strokeWidthPx(w))
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.08f, size.height * 0.62f),
            androidx.compose.ui.geometry.Offset(w * 0.08f, size.height * 0.95f), strokeWidthPx(w))
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.92f, size.height * 0.62f),
            androidx.compose.ui.geometry.Offset(w * 0.92f, size.height * 0.95f), strokeWidthPx(w))
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.05f, size.height * 0.60f),
            androidx.compose.ui.geometry.Offset(w * 0.50f, size.height * 0.15f), strokeWidthPx(w))
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.50f, size.height * 0.15f),
            androidx.compose.ui.geometry.Offset(w * 0.95f, size.height * 0.60f), strokeWidthPx(w))
    }
}

/** A basket with two wheels: stores and deliveries. */
@Composable
internal fun CartGlyph(color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        val s = strokeWidthPx(w)
        drawLine(color, androidx.compose.ui.geometry.Offset(w * 0.10f, size.height * 0.25f),
            androidx.compose.ui.geometry.Offset(w * 0.30f, size.height * 0.25f), s)
        val basket = androidx.compose.ui.graphics.Path()
        basket.moveTo(w * 0.22f, size.height * 0.40f)
        basket.lineTo(w * 0.90f, size.height * 0.40f)
        basket.lineTo(w * 0.78f, size.height * 0.78f)
        basket.lineTo(w * 0.34f, size.height * 0.78f)
        basket.close()
        drawPath(basket, color, style = Stroke(width = s))
        drawCircle(color, radius = w * 0.08f, center = androidx.compose.ui.geometry.Offset(w * 0.42f, size.height * 0.92f))
        drawCircle(color, radius = w * 0.08f, center = androidx.compose.ui.geometry.Offset(w * 0.72f, size.height * 0.92f))
    }
}

/** A steering wheel: drive-ability. */
@Composable
internal fun WheelGlyph(color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        val s = strokeWidthPx(w)
        drawCircle(color, radius = w * 0.42f, center = center, style = Stroke(width = s))
        drawLine(color, androidx.compose.ui.geometry.Offset(center.x - w * 0.42f, center.y),
            androidx.compose.ui.geometry.Offset(center.x + w * 0.42f, center.y), s)
        drawLine(color, center, androidx.compose.ui.geometry.Offset(center.x, center.y + w * 0.42f), s)
    }
}
