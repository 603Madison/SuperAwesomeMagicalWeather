package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

const val NWS_BASE = "https://api.weather.gov"

/** Raised for points api.weather.gov doesn't cover (its 404 on /points/), like the mobile client. */
class OutsideNwsCoverageException : Exception("Outside NWS coverage")

/** The structured icon the contract fixes: `{"isDay":true,"codes":[{"code":"few","pop":30}]}`. */
@Serializable
data class IconCodeOut(val code: String, val pop: Int?)

@Serializable
data class IconOut(val isDay: Boolean, val codes: List<IconCodeOut>)

/**
 * Normalized sky state with the mobile core's model/WeatherCondition.kt ranks (ties resolved by
 * the same first-max rule) and the contract's condition vocabulary for the hero sky gradient.
 * The contract's list has no partly_cloudy: sct folds into mostly_cloudy (the exact NWS code
 * always stays in `icon.codes`, where the SPA draws the precise glyph from).
 */
enum class Condition(val rank: Int, val slug: String) {
    CLEAR(0, "clear"),
    MOSTLY_CLEAR(1, "mostly_clear"),
    PARTLY_CLOUDY(2, "mostly_cloudy"),
    MOSTLY_CLOUDY(3, "mostly_cloudy"),
    OVERCAST(4, "cloudy"),
    WINDY(5, "wind"),
    HOT(5, "hot"),
    COLD(5, "cold"),
    HAZE(6, "haze"),
    SMOKE(7, "smoke"),
    DUST(7, "dust"),
    FOG(8, "fog"),
    DRIZZLE(9, "showers"),
    SHOWERS(10, "showers"),
    RAIN(11, "rain"),
    HEAVY_RAIN(12, "rain"),
    SNOW(12, "snow"),
    RAIN_SNOW(13, "wintry_mix"),
    SLEET(14, "wintry_mix"),
    FREEZING_RAIN(15, "wintry_mix"),
    BLIZZARD(16, "blizzard"),
    THUNDERSTORM(16, "thunderstorm"),
    TROPICAL_STORM(18, "tropical_storm"),
    HURRICANE(19, "hurricane"),
    TORNADO(20, "tornado"),
    UNKNOWN(-1, "unknown"),
    ;

    companion object {
        fun mostSignificant(conditions: Iterable<Condition>): Condition =
            conditions.maxByOrNull { it.rank } ?: UNKNOWN

        /** Keyword fallback for free-text descriptions ("Light Rain and Fog/Mist"). */
        fun fromText(text: String?): Condition {
            if (text.isNullOrBlank()) return UNKNOWN
            val t = text.lowercase(Locale.ROOT)
            return when {
                "tornado" in t || "funnel" in t -> TORNADO
                "hurricane" in t -> HURRICANE
                "tropical storm" in t -> TROPICAL_STORM
                "thunder" in t || "t-storm" in t -> THUNDERSTORM
                "blizzard" in t -> BLIZZARD
                "freezing" in t -> FREEZING_RAIN
                "sleet" in t || "ice pellet" in t -> SLEET
                "snow" in t && ("rain" in t || "wintry" in t) -> RAIN_SNOW
                "snow" in t || "flurr" in t -> SNOW
                "heavy rain" in t -> HEAVY_RAIN
                "shower" in t -> SHOWERS
                "drizzle" in t -> DRIZZLE
                "rain" in t -> RAIN
                "fog" in t || "mist" in t -> FOG
                "smoke" in t -> SMOKE
                "dust" in t || "sand" in t -> DUST
                "haze" in t -> HAZE
                "mostly cloudy" in t || "considerable cloud" in t -> MOSTLY_CLOUDY
                "partly" in t -> PARTLY_CLOUDY
                "mostly sunny" in t || "mostly clear" in t || "few clouds" in t -> MOSTLY_CLEAR
                "overcast" in t || "cloudy" in t -> OVERCAST
                "sunny" in t || "clear" in t || "fair" in t -> CLEAR
                "wind" in t || "breezy" in t || "blustery" in t -> WINDY
                "hot" in t -> HOT
                "cold" in t -> COLD
                else -> UNKNOWN
            }
        }
    }
}

/**
 * Ported from the mobile core's nws/NwsIcons.kt, keeping each segment's `,pop` so the SPA can
 * show precipitation chances on the icon itself. When an icon combines two conditions, the more
 * significant one wins.
 */
object NwsIcons {
    class Parsed(val icon: IconOut, val condition: Condition)

    fun parse(iconUrl: String?): Parsed? {
        if (iconUrl.isNullOrBlank()) return null
        val path = iconUrl.substringBefore('?')
        val after = path.substringAfter("/icons/", missingDelimiterValue = "")
        if (after.isEmpty()) return null
        // land|marine / day|night / code[,pct] / code[,pct]
        val segments = after.split('/').drop(1)
        if (segments.isEmpty()) return null
        val isDay = segments.first() != "night"
        val codes = segments.drop(1).map { segment ->
            IconCodeOut(
                code = segment.substringBefore(','),
                pop = segment.substringAfter(',', "").toIntOrNull(),
            )
        }
        val condition = Condition.mostSignificant(codes.mapNotNull { conditionForCode(it.code) })
        return Parsed(IconOut(isDay, codes), condition)
    }

    fun conditionForCode(code: String): Condition? = when (code) {
        "skc" -> Condition.CLEAR
        "few" -> Condition.MOSTLY_CLEAR
        "sct" -> Condition.PARTLY_CLOUDY
        "bkn" -> Condition.MOSTLY_CLOUDY
        "ovc" -> Condition.OVERCAST
        "wind_skc", "wind_few", "wind_sct", "wind_bkn", "wind_ovc" -> Condition.WINDY
        "snow" -> Condition.SNOW
        "rain_snow" -> Condition.RAIN_SNOW
        "rain_sleet", "snow_sleet", "sleet" -> Condition.SLEET
        "fzra", "rain_fzra", "snow_fzra" -> Condition.FREEZING_RAIN
        "rain" -> Condition.RAIN
        "rain_showers", "rain_showers_hi" -> Condition.SHOWERS
        "tsra", "tsra_sct", "tsra_hi" -> Condition.THUNDERSTORM
        "tornado" -> Condition.TORNADO
        "hurricane" -> Condition.HURRICANE
        "tropical_storm" -> Condition.TROPICAL_STORM
        "dust" -> Condition.DUST
        "smoke" -> Condition.SMOKE
        "haze" -> Condition.HAZE
        "hot" -> Condition.HOT
        "cold" -> Condition.COLD
        "blizzard" -> Condition.BLIZZARD
        "fog" -> Condition.FOG
        else -> null
    }
}

/** Grid metadata for a coordinate, from `/points/{lat},{lon}` (mobile nws/NwsParsers.kt). */
data class NwsPoint(
    val gridId: String,
    val gridX: Int,
    val gridY: Int,
    val forecastUrl: String,
    val hourlyUrl: String,
    val stationsUrl: String,
    val timeZone: String,
    val city: String?,
    val state: String?,
    val radarStation: String?,
    val gridDataUrl: String?,
)

data class NwsStation(val id: String, val name: String?)

/** One parsed forecast period, day or night (mobile NwsParsers.Period), with what the contract emits. */
class Period(
    val name: String,
    /** Raw startTime: local wall time with the place's offset, e.g. "2026-12-18T21:00:00-05:00". */
    val startText: String,
    val start: OffsetDateTime,
    /** endTime when the feed carries it; NWS periods are 12 h (daily) or 1 h (hourly) otherwise. */
    val end: OffsetDateTime?,
    val isDaytime: Boolean,
    val temperatureC: Double?,
    val condition: Condition,
    val icon: IconOut?,
    val iconIsDay: Boolean,
    val shortForecast: String?,
    /** The forecast prose; the mobile NwsParsers keeps it as dayDetail/nightDetail for amount fallback. */
    val detailedForecast: String? = null,
    val precipitationChance: Int?,
    val windKph: Double?,
    val windDirection: String?,
    val humidityPercent: Double?,
    val dewpointC: Double?,
)

/** A merged forecast day: NWS's day period, its night period, and the calendar date. */
class MergedDay(val date: LocalDate, var day: Period?, var night: Period?)

/** A station observation in metric, before it's dressed as the /api/current envelope. */
class Observed(
    val observedAt: String?,
    val stationName: String?,
    val text: String?,
    val icon: IconOut?,
    val condition: Condition,
    val isDaytime: Boolean,
    val temperatureC: Double?,
    val feelsLikeC: Double?,
    val dewpointC: Double?,
    val humidityPercent: Double?,
    val windSpeedKph: Double?,
    val windGustKph: Double?,
    val windDirectionDeg: Double?,
    val pressureHpa: Double?,
    val visibilityKm: Double?,
    val precipitationMm: Double?,
)

@Serializable
data class AlertOut(
    val id: String,
    val event: String,
    val headline: String?,
    val description: String?,
    val instruction: String?,
    val severity: String?,
    val urgency: String?,
    val certainty: String?,
    val sent: String?,
    val effective: String?,
    val onset: String?,
    val expires: String?,
    val ends: String?,
    val areaDesc: String?,
    val senderName: String?,
    /** The alert's GeoJSON shape as weather.gov sent it; null when it covers whole counties. */
    val geometry: JsonElement?,
    /**
     * The VTEC event identity ("GYX.HW.W.3"), when the alert has one: the same for weather.gov
     * and the IEM backup, so notifications don't repeat an alert when the source flips. In-memory
     * only, never part of the response.
     */
    @kotlinx.serialization.Transient val eventKey: String? = null,
)

/** [source]: `nws` (weather.gov), or `iem` when weather.gov failed and the IEM backup answered. */
@Serializable
data class AlertsBody(val alerts: List<AlertOut>, val source: String = "nws")

/** One quantity from the NWS gridpoint forecast: values over time intervals, all metric. */
class GridSeries(val entries: List<Entry>) {
    data class Entry(val start: Instant, val end: Instant, val value: Double)

    fun at(t: Instant): Double? = entries.firstOrNull { !t.isBefore(it.start) && t.isBefore(it.end) }?.value

    private fun overlapping(from: Instant, to: Instant) = entries.filter { it.end.isAfter(from) && it.start.isBefore(to) }

    /** The values active at any moment in [from, to): daily min/max ranges (the contract's humidityRange). */
    fun values(from: Instant, to: Instant): List<Double> = overlapping(from, to).map { it.value }

    /** Total of an accumulated quantity over [from, to), each period counted in proportion to its overlap. */
    fun sum(from: Instant, to: Instant): Double? {
        val parts = overlapping(from, to)
        if (parts.isEmpty()) return null
        return parts.sumOf { e ->
            val overlap = Duration.between(e.start.coerceAtLeast(from), e.end.coerceAtMost(to)).toMillis().toDouble()
            val length = Duration.between(e.start, e.end).toMillis().toDouble()
            if (length <= 0) 0.0 else e.value * overlap / length
        }
    }

    fun max(from: Instant, to: Instant): Double? = overlapping(from, to).maxOfOrNull { it.value }

    companion object {
        val EMPTY = GridSeries(emptyList())
    }
}

/** Raw numeric forecast from `/gridpoints/{wfo}/{x},{y}` (ported from the mobile GridData.kt). */
class NwsGridData(
    val dewpoint: GridSeries,
    val humidity: GridSeries,
    val apparentTemperature: GridSeries,
    val skyCover: GridSeries,
    val windDirection: GridSeries,
    val windSpeed: GridSeries,
    val windGust: GridSeries,
    val precipitation: GridSeries,
    val snow: GridSeries,
    val ice: GridSeries,
    val thunderChance: GridSeries,
) {
    companion object {
        fun parse(element: JsonElement): NwsGridData {
            val p = element.asObj()?.obj("properties") ?: return EMPTY_GRID
            fun series(name: String, convert: (QuantValue) -> Double?): GridSeries {
                val o = p.obj(name) ?: return GridSeries.EMPTY
                val unit = o.str("uom")?.substringAfter(':') ?: ""
                val entries = o.arr("values").orEmpty().mapNotNull { value ->
                    val v = value.asObj() ?: return@mapNotNull null
                    val raw = v.dbl("value") ?: return@mapNotNull null
                    val (start, end) = parseValidTime(v.str("validTime")) ?: return@mapNotNull null
                    convert(QuantValue(raw, unit))?.let { GridSeries.Entry(start, end, it) }
                }
                return GridSeries(entries)
            }
            val percent: (QuantValue) -> Double? = { it.value }
            return NwsGridData(
                dewpoint = series("dewpoint") { it.toCelsius() },
                humidity = series("relativeHumidity", percent),
                apparentTemperature = series("apparentTemperature") { it.toCelsius() },
                skyCover = series("skyCover", percent),
                windDirection = series("windDirection") { it.toDegrees() },
                windSpeed = series("windSpeed") { it.toKph() },
                windGust = series("windGust") { it.toKph() },
                precipitation = series("quantitativePrecipitation") { it.toMm() },
                snow = series("snowfallAmount") { it.toMm() },
                ice = series("iceAccumulation") { it.toMm() },
                thunderChance = series("probabilityOfThunder", percent),
            )
        }

        /** "2026-10-29T04:00:00+00:00/PT2H" -> [start, end). */
        fun parseValidTime(value: String?): Pair<Instant, Instant>? {
            val (startText, durationText) = value?.split('/')?.takeIf { it.size == 2 } ?: return null
            val start = runCatching { OffsetDateTime.parse(startText).toInstant() }.getOrNull() ?: return null
            val duration = runCatching { Duration.parse(durationText) }.getOrNull() ?: return null
            return start to start.plus(duration)
        }

        private val EMPTY_GRID = NwsGridData(
            GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY,
            GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY, GridSeries.EMPTY,
            GridSeries.EMPTY,
        )
    }
}

/** The parsers (pure) and fetchers (network) for api.weather.gov, mirroring the mobile core. */
object NwsApi {
    private val NUMBER = Regex("""\d+(?:\.\d+)?""")

    fun parsePoint(element: JsonElement): NwsPoint {
        val p = element.asObj()?.obj("properties") ?: throw ApiError.upstream("weather.gov sent an unexpected answer.")
        val relative = p.obj("relativeLocation")?.obj("properties")
        return NwsPoint(
            gridId = p.str("gridId") ?: throw ApiError.upstream("weather.gov sent no grid for this point."),
            gridX = p.int("gridX") ?: 0,
            gridY = p.int("gridY") ?: 0,
            forecastUrl = p.str("forecast") ?: throw OutsideNwsCoverageException(),
            hourlyUrl = p.str("forecastHourly") ?: "",
            stationsUrl = p.str("observationStations") ?: "",
            timeZone = p.str("timeZone") ?: "UTC",
            city = relative?.str("city"),
            state = relative?.str("state"),
            radarStation = p.str("radarStation"),
            gridDataUrl = p.str("forecastGridData"),
        )
    }

    fun parseStations(element: JsonElement, limit: Int = 5): List<NwsStation> =
        element.asObj()?.arr("features").orEmpty().mapNotNull { feature ->
            val props = feature.asObj()?.obj("properties") ?: return@mapNotNull null
            val id = props.str("stationIdentifier") ?: return@mapNotNull null
            NwsStation(id = id, name = props.str("name"))
        }.take(limit)

    /** Latest observation (mobile NwsParsers.parseObservation + JsonExt.quant), metric, null-safe. */
    fun parseObservation(element: JsonElement, fallbackStationName: String?): Observed {
        val p = element.asObj()?.obj("properties") ?: throw ApiError.upstream("The observation has no data.")
        // NWS spells out "Unknown" for sparse aviation observations (Pease AFB does it every
        // evening); that is no description, not a description. null lets every client fall back
        // to its icon-derived label instead of printing the word (owner: web hero read
        // "Unknown" under 45° while the phone showed a dash).
        val description = p.str("textDescription")?.takeIf { it.isNotBlank() && !it.equals("Unknown", ignoreCase = true) }
        val icon = NwsIcons.parse(p.str("icon"))
        val temperature = p.quant("temperature")?.toCelsius()
        val humidity = p.quant("relativeHumidity")?.toPercent()
        val wind = p.quant("windSpeed")?.toKph()
        return Observed(
            observedAt = p.str("timestamp"),
            stationName = p.str("stationName") ?: fallbackStationName,
            text = description,
            icon = icon?.icon,
            condition = icon?.condition?.takeIf { it != Condition.UNKNOWN } ?: Condition.fromText(description),
            isDaytime = icon?.icon?.isDay ?: true,
            temperatureC = temperature,
            feelsLikeC = p.quant("heatIndex")?.toCelsius() ?: p.quant("windChill")?.toCelsius()
                ?: temperature?.let { Units.feelsLikeC(it, humidity, wind) },
            dewpointC = p.quant("dewpoint")?.toCelsius(),
            humidityPercent = humidity,
            windSpeedKph = wind,
            windGustKph = p.quant("windGust")?.toKph(),
            windDirectionDeg = p.quant("windDirection")?.toDegrees(),
            pressureHpa = (p.quant("barometricPressure") ?: p.quant("seaLevelPressure"))?.toHpa(),
            visibilityKm = p.quant("visibility")?.toKm(),
            precipitationMm = p.quant("precipitationLastHour")?.toMm(),
        )
    }

    fun parsePeriods(element: JsonElement): List<Period> {
        val periods = element.asObj()?.obj("properties")?.arr("periods") ?: return emptyList()
        return periods.mapNotNull { period ->
            val o = period.asObj() ?: return@mapNotNull null
            val startText = o.str("startTime") ?: return@mapNotNull null
            val start = runCatching { OffsetDateTime.parse(startText) }.getOrNull() ?: return@mapNotNull null
            val isDay = o.bool("isDaytime") ?: true
            val icon = NwsIcons.parse(o.str("icon"))
            val short = o.str("shortForecast")
            val windKph = parseWind(o["windSpeed"])
            Period(
                name = o.str("name").orEmpty(),
                startText = startText,
                start = start,
                end = o.str("endTime")?.let { runCatching { OffsetDateTime.parse(it) }.getOrNull() },
                isDaytime = isDay,
                temperatureC = parseTemperature(o),
                condition = icon?.condition?.takeIf { it != Condition.UNKNOWN } ?: Condition.fromText(short),
                icon = icon?.icon,
                iconIsDay = icon?.icon?.isDay ?: isDay,
                shortForecast = short,
                detailedForecast = o.str("detailedForecast"),
                precipitationChance = o.quant("probabilityOfPrecipitation")?.value?.toInt(),
                windKph = windKph,
                windDirection = o.str("windDirection"),
                humidityPercent = o.quant("relativeHumidity")?.value,
                dewpointC = o.quant("dewpoint")?.toCelsius(),
            )
        }
    }

    /** `temperature` is normally an integer in `temperatureUnit`, but may be a quantitative value. */
    private fun parseTemperature(period: JsonObject): Double? = when (val t = period["temperature"]) {
        is JsonObject -> period.quant("temperature")?.toCelsius()
        is JsonPrimitive -> t.doubleOrNull?.let { v ->
            if (period.str("temperatureUnit") == "C") v else Units.fToC(v)
        }
        else -> null
    }

    /** Handles "10 mph", "10 to 15 mph", "20 km/h", or a quantitative value; the maximum, in km/h. */
    internal fun parseWind(element: JsonElement?): Double? = when (element) {
        is JsonObject -> {
            val unit = element.str("unitCode")?.substringAfter(':') ?: ""
            val v = element.dbl("maxValue") ?: element.dbl("value")
            v?.let {
                when (unit) {
                    "km_h-1" -> it
                    "m_s-1" -> it * 3.6
                    else -> Units.mphToKph(it)
                }
            }
        }
        is JsonPrimitive -> {
            val text = element.content
            val max = NUMBER.findAll(text).mapNotNull { it.value.toDoubleOrNull() }.maxOrNull()
            max?.let { if ("km" in text) it else Units.mphToKph(it) }
        }
        else -> null
    }

    /**
     * Period wind direction in degrees. NWS writes these as full words ("South"), unlike
     * the abbreviations Units.compassToDegrees knows; the contract's daily windDirection
     * is numeric, so both forms are accepted here.
     */
    fun windDirectionDegrees(text: String?): Double? {
        if (text == null) return null
        Units.compassToDegrees(text)?.let { return it }
        return WORD_DIRECTIONS[text.trim().lowercase(Locale.ROOT)]
    }

    private val WORD_DIRECTIONS = mapOf(
        "north" to 0.0, "north northeast" to 22.5, "northeast" to 45.0, "east northeast" to 67.5,
        "east" to 90.0, "east southeast" to 112.5, "southeast" to 135.0, "south southeast" to 157.5,
        "south" to 180.0, "south southwest" to 202.5, "southwest" to 225.0, "west southwest" to 247.5,
        "west" to 270.0, "west northwest" to 292.5, "northwest" to 315.0, "north northwest" to 337.5,
    )

    /**
     * NWS issues alternating 12-hour day/night periods. Pair them into calendar days in the
     * location's zone; a night period that starts before noon ("Overnight") belongs to the
     * previous evening (mobile NwsParsers.parseDaily).
     */
    fun mergeDays(periods: List<Period>, zone: ZoneId): List<MergedDay> {
        val days = LinkedHashMap<LocalDate, MergedDay>()
        for (p in periods) {
            val local = p.start.atZoneSameInstant(zone)
            val date = if (!p.isDaytime && local.hour < 12) local.toLocalDate().minusDays(1) else local.toLocalDate()
            val entry = days.getOrPut(date) { MergedDay(date, null, null) }
            if (p.isDaytime) entry.day = entry.day ?: p else entry.night = entry.night ?: p
        }
        return days.values.filter { it.day != null || it.night != null }
    }

    /** Active alerts, Actual messages only, sorted for display like the mobile alerts list. */
    fun parseAlerts(element: JsonElement): List<AlertOut> {
        val features = element.asObj()?.arr("features").orEmpty()
        return features.mapNotNull { feature ->
            val o = feature.asObj() ?: return@mapNotNull null
            val p = o.obj("properties") ?: return@mapNotNull null
            // Skip test and exercise messages, and cancellations that still sit in the feed.
            val status = p.str("status")
            if (status != null && !status.equals("Actual", ignoreCase = true)) return@mapNotNull null
            if (p.str("messageType").equals("Cancel", ignoreCase = true)) return@mapNotNull null
            val id = o.str("id") ?: p.str("id") ?: p.str("@id") ?: return@mapNotNull null
            AlertOut(
                id = id,
                event = p.str("event") ?: "Weather alert",
                headline = p.str("headline"),
                description = p.str("description"),
                instruction = p.str("instruction"),
                severity = p.str("severity"),
                urgency = p.str("urgency"),
                certainty = p.str("certainty"),
                sent = p.str("sent"),
                effective = p.str("effective"),
                onset = p.str("onset"),
                expires = p.str("expires"),
                ends = p.str("ends"),
                areaDesc = p.str("areaDesc"),
                senderName = p.str("senderName"),
                geometry = o["geometry"],
                eventKey = p.obj("parameters")?.arr("VTEC")?.firstNotNullOfOrNull { vtecKeyOf((it as? JsonPrimitive)?.content) },
            )
        }.sortedWith(alertDisplayOrder)
    }

    /** "/O.CON.KGYX.HW.W.0003.000000T0000Z-261229T0600Z/" → "GYX.HW.W.3" (operational events only). */
    internal fun vtecKeyOf(vtec: String?): String? {
        val m = VTEC.find(vtec ?: return null) ?: return null
        val (office, ph, sig, etn) = m.destructured
        return IemAlerts.vtecKey(office, ph, sig, etn.toLong())
    }

    private val VTEC = Regex("/O\\.[A-Z]{3}\\.([A-Z]{4})\\.([A-Z]{2})\\.([A-Z])\\.(\\d{4})\\.")

    /** Like the mobile AlertClassifier.displayOrder: warnings first, then severity, then onset. */
    internal val alertDisplayOrder: Comparator<AlertOut> =
        compareBy({ categoryRank(it.event) }, { severityRank(it.severity) }, { startInstant(it) ?: Instant.MAX })

    private fun categoryRank(event: String): Int = when {
        event.endsWith("Warning", ignoreCase = true) || event.endsWith("Emergency", ignoreCase = true) ||
            event.equals("Evacuation Immediate", ignoreCase = true) ||
            event.equals("Civil Danger Warning", ignoreCase = true) -> 0
        event.endsWith("Watch", ignoreCase = true) -> 1
        event.endsWith("Advisory", ignoreCase = true) -> 2
        event.endsWith("Statement", ignoreCase = true) || event.endsWith("Outlook", ignoreCase = true) ||
            event.endsWith("Message", ignoreCase = true) || event.endsWith("Forecast", ignoreCase = true) -> 3
        else -> 4
    }

    private fun severityRank(severity: String?): Int = when (severity?.lowercase(Locale.ROOT)) {
        "extreme" -> 0
        "severe" -> 1
        "moderate" -> 2
        "minor" -> 3
        else -> 4
    }

    private fun startInstant(alert: AlertOut): Instant? =
        (alert.onset ?: alert.effective)?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }

    // --- fetchers (the only network calls in this file) ---

    suspend fun point(upstream: Upstream, key: String): NwsPoint = try {
        parsePoint(upstream.getJson("$NWS_BASE/points/$key", Upstream.NWS_ACCEPT))
    } catch (e: HttpStatusException) {
        // 404 on /points/ means the coordinate is outside the NWS grid; other 4xx are bad points too.
        if (e.code in 400..499) throw OutsideNwsCoverageException() else throw e
    }

    /** The points response carries follow-up URLs; only follow ones on the NWS API host. */
    private fun requireNwsUrl(url: String): String {
        if (url.isBlank() || !url.startsWith("$NWS_BASE/")) throw ApiError.upstream("weather.gov sent an unexpected link.")
        return url
    }

    suspend fun stations(upstream: Upstream, point: NwsPoint): List<NwsStation> =
        parseStations(upstream.getJson(requireNwsUrl(point.stationsUrl), Upstream.NWS_ACCEPT))

    suspend fun latestObservation(upstream: Upstream, station: NwsStation): Observed =
        parseObservation(
            upstream.getJson("$NWS_BASE/stations/${station.id.encodePathSegment()}/observations/latest", Upstream.NWS_ACCEPT),
            station.name,
        )

    suspend fun hourlyPeriods(upstream: Upstream, point: NwsPoint): List<Period> =
        parsePeriods(upstream.getJson(requireNwsUrl(point.hourlyUrl), Upstream.NWS_ACCEPT))

    suspend fun dailyPeriods(upstream: Upstream, point: NwsPoint): List<Period> =
        parsePeriods(upstream.getJson(requireNwsUrl(point.forecastUrl), Upstream.NWS_ACCEPT))

    suspend fun gridData(upstream: Upstream, point: NwsPoint): NwsGridData {
        val url = point.gridDataUrl?.takeIf { it.isNotBlank() }
            ?: requireNwsUrl("$NWS_BASE/gridpoints/${point.gridId}/${point.gridX},${point.gridY}")
        return parseGrid(upstream.getJson(requireNwsUrl(url), Upstream.NWS_ACCEPT))
    }

    fun parseGrid(element: JsonElement): NwsGridData = NwsGridData.parse(element)

    suspend fun alerts(upstream: Upstream, key: String): List<AlertOut> =
        parseAlerts(upstream.getJson("$NWS_BASE/alerts/active?point=$key", Upstream.NWS_ACCEPT))

    fun zoneOf(point: NwsPoint): ZoneId = runCatching { ZoneId.of(point.timeZone) }.getOrDefault(java.time.ZoneOffset.UTC)

    private fun String.encodePathSegment(): String = filter { it.isLetterOrDigit() || it == '_' || it == '-' }
}

/** Wall time without the offset, "2026-12-18T21:00" — the contract's convention for local times. */
internal fun OffsetDateTime.localWallTime(): String = format(WALL_TIME)

private val WALL_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")
