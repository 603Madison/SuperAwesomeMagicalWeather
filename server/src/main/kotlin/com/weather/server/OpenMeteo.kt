package com.weather.server

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import java.net.URLEncoder
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

const val OPEN_METEO_BASE = "https://api.open-meteo.com"
const val AIR_QUALITY_BASE = "https://air-quality-api.open-meteo.com"
const val GEOCODING_BASE = "https://geocoding-api.open-meteo.com"
const val AIRNOW_BASE = "https://www.airnowapi.org"

@Serializable
data class GeoResult(
    val name: String,
    val admin1: String?,
    val country: String?,
    val countryCode: String?,
    val lat: Double,
    val lon: Double,
)

@Serializable
data class GeoBody(val results: List<GeoResult>)

@Serializable
data class NowcastBody(val time: List<Long>, val precipMm: List<Double>, val snowCm: List<Double>)

/**
 * One past hour for /api/forecast's optional `past` series (docs/server-api.md): the web
 * storm-recap mode's shape of "what actually fell". Amounts metric, wall-time start in the
 * place's zone, condition a WMO-code guess (estimates, labelled so in the UI).
 */
@Serializable
data class PastHour(
    val start: String,
    val temperatureC: Double?,
    val precipMm: Double?,
    val snowCm: Double?,
    val rainMm: Double?,
    val windSpeedKph: Double?,
    val windGustKph: Double?,
    val windDirection: Int?,
    val humidity: Double?,
    val skyCover: Double?,
    val condition: String,
)

/** One /api/field variable: the Open-Meteo hourly keys and the units the contract promises. */
data class FieldSpec(val key: String, val hourly: List<String>, val units: String, val directionKey: String?)

/** The values (and optional wind directions) read back from one multi-point answer. */
data class FieldFetch(val values: List<Double?>, val directions: List<Double?>?)

/** The /api/field response: a row-major grid from the northern edge, metric, with its range. */
@Serializable
data class FieldBody(
    @SerialName("var") val variable: String,
    val units: String,
    val nx: Int,
    val ny: Int,
    val bbox: List<Double>,
    val hoursAhead: Int,
    val values: List<Double?>,
    val directions: List<Double?>?,
    val min: Double,
    val max: Double,
    val source: String,
)

object Fields {
    val SPECS: Map<String, FieldSpec> = linkedMapOf(
        "wind" to FieldSpec("wind", listOf("wind_speed_10m", "wind_direction_10m"), "km/h", "wind_direction_10m"),
        "gusts" to FieldSpec("gusts", listOf("wind_gusts_10m"), "km/h", null),
        "temp" to FieldSpec("temp", listOf("temperature_2m"), "°C", null),
        "rh" to FieldSpec("rh", listOf("relative_humidity_2m"), "%", null),
        "pressure" to FieldSpec("pressure", listOf("pressure_msl"), "hPa", null),
        "clouds" to FieldSpec("clouds", listOf("cloud_cover"), "%", null),
    )
}

@Serializable
data class AirCurrent(
    val time: String?,
    val usAqi: Int?,
    val pm25Aqi: Int?,
    val ozoneAqi: Int?,
    val uvIndex: Double?,
)

@Serializable
data class AirDay(val date: String, val usAqi: Int)

@Serializable
data class AirHourly(val time: List<String>, val usAqi: List<Double>, val uvIndex: List<Double>)

@Serializable
data class AirBody(
    val source: String,
    val timeZone: String,
    val current: AirCurrent?,
    val daily: List<AirDay>,
    val hourly: AirHourly,
)

/**
 * Open-Meteo's corner of the upstream family (keyless, the same the mobile app uses):
 * geocoding, the 15-minute nowcast, sunrise/sunset for the daily entries, and CAMS air quality.
 */
object OpenMeteo {
    /** Desktop's DesktopPlaceSearch rules: "lat, lon" answers itself, names go to the geocoder. */
    private val COORDINATES = Regex("""^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$""")

    suspend fun geoSearch(upstream: Upstream, query: String): GeoBody {
        val q = query.trim().take(100)
        if (q.length < 2) return GeoBody(emptyList())
        geoSearchCoords(q)?.let { return GeoBody(listOf(it)) }
        val url = "$GEOCODING_BASE/v1/search?name=${URLEncoder.encode(q, "UTF-8")}&count=10&language=en&format=json"
        return GeoBody(parseGeo(upstream.getJson(url)))
    }

    /** Typed coordinates answer themselves, exactly as the mobile search does. */
    fun geoSearchCoords(query: String): GeoResult? = COORDINATES.matchEntire(query.trim())?.let { m ->
        val lat = m.groupValues[1].toDouble()
        val lon = m.groupValues[2].toDouble()
        if (lat in -90.0..90.0 && lon in -180.0..180.0) {
            fun t(v: Double) = Params.plainDecimal(v, 4)
            GeoResult("${t(lat)}, ${t(lon)}", null, null, null, lat, lon)
        } else {
            null
        }
    }

    fun parseGeo(element: JsonElement): List<GeoResult> =
        element.asObj()?.arr("results").orEmpty().mapNotNull { it.asObj() }.mapNotNull { o ->
            val lat = o.dbl("latitude")?.takeIf { it in -90.0..90.0 } ?: return@mapNotNull null
            val lon = o.dbl("longitude")?.takeIf { it in -180.0..180.0 } ?: return@mapNotNull null
            val name = o.str("name") ?: return@mapNotNull null
            GeoResult(
                name = name,
                admin1 = o.str("admin1"),
                country = o.str("country"),
                countryCode = o.str("country_code"),
                lat = lat,
                lon = lon,
            )
        }
            // NWS covers the US and Canada best: list those first (as the mobile apps do).
            .sortedBy { if (it.countryCode == "US" || it.countryCode == "CA") 0 else 1 }

    /**
     * A gridded scalar field over a bounding box (docs/server-api.md /api/field), from
     * Open-Meteo's multi-point POST. Coordinates are sent row-major, top (maxLat) first, so the
     * answer rebuilds rows by position. One request per layer frame; the model data itself
     * updates hourly, so this is cheap to cache.
     */
    suspend fun field(upstream: Upstream, spec: FieldSpec, lats: List<Double>, lons: List<Double>, hoursAhead: Int): FieldFetch {
        val body = buildString {
            append("{\"latitude\":[")
            lats.joinTo(this) { "%.4f".format(Locale.ROOT, it) }
            append("],\"longitude\":[")
            lons.joinTo(this) { "%.4f".format(Locale.ROOT, it) }
            append("],\"hourly\":[")
            spec.hourly.joinTo(this) { "\"$it\"" }
            append("],\"forecast_hours\":").append((hoursAhead + 2).coerceAtMost(360)).append("}")
        }
        val answer = upstream.postJson("$OPEN_METEO_BASE/v1/forecast", body)
        return FieldFetch(
            values = parseFieldPoints(answer, spec.hourly.first(), hoursAhead),
            directions = spec.directionKey?.let { parseFieldPoints(answer, it, hoursAhead) },
        )
    }

    /** Multi-location answers are a JSON array in request order; a single point may come as an object. */
    internal fun parseFieldPoints(element: JsonElement, key: String, hoursAhead: Int): List<Double?> {
        val locations = if (element is JsonArray) element.toList() else listOf(element)
        return locations.map { location ->
            val series = location.asObj()?.obj("hourly")?.arr(key) ?: return@map null
            (series.getOrNull(hoursAhead) as? JsonPrimitive)
                ?.takeIf { !it.isString && it != JsonNull }?.doubleOrNull
        }
    }

    /**
     * The last few hours *behind* now — the past series behind /api/forecast's `past` param
     * (docs/server-api.md). Open-Meteo's forecast API with `past_days` carries the model
     * analysis for yesterday and today, so this is an estimate of what actually fell, not a
     * station gauge; the web recap labels it as such (ACIS daily precipitation is the truth
     * for totals). Wall strings follow the contract's convention: place-local, no offset
     * (the same `timezone` the caller already resolved). Times strictly before [nowWall].
     */
    suspend fun pastHours(upstream: Upstream, lat: Double, lon: Double, zone: ZoneId, hours: Int): List<PastHour> {
        val url = "$OPEN_METEO_BASE/v1/forecast?latitude=${"%.4f".format(Locale.ROOT, lat)}" +
            "&longitude=${"%.4f".format(Locale.ROOT, lon)}" +
            "&hourly=temperature_2m,precipitation,snowfall,rain,showers,wind_speed_10m,wind_gusts_10m," +
            "wind_direction_10m,relative_humidity_2m,cloud_cover,weather_code" +
            "&past_days=2&forecast_days=1&timezone=${URLEncoder.encode(zone.id, "UTF-8")}&wind_speed_unit=kmh"
        // Wall strings in the place's own zone, same format Open-Meteo's timezone= returns.
        val now = java.time.ZonedDateTime.now(zone).format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm"))
        return parsePastHours(upstream.getJson(url), now, hours)
    }

    /** Pure half (unit-tested): split the wall-time/series arrays, keep the last [hours] past rows. */
    internal fun parsePastHours(element: JsonElement, now: String, hours: Int): List<PastHour> {
        val hourly = element.asObj()?.obj("hourly") ?: return emptyList()
        fun strs(key: String) = hourly.arr(key).orEmpty().map { (it as? JsonPrimitive)?.content }
        fun nums(key: String) = hourly.arr(key).orEmpty().map { (it as? JsonPrimitive)?.doubleOrNull }
        val times = strs("time"); val temps = nums("temperature_2m"); val precip = nums("precipitation")
        val snow = nums("snowfall"); val rain = nums("rain"); val showers = nums("showers"); val wind = nums("wind_speed_10m"); val gust = nums("wind_gusts_10m")
        val dir = nums("wind_direction_10m"); val hum = nums("relative_humidity_2m")
        val cloud = nums("cloud_cover"); val codes = nums("weather_code")
        val rows = times.indices.mapNotNull { i ->
            val t = times[i] ?: return@mapNotNull null
            if (t >= now) return@mapNotNull null // wall strings compare lexically at equal format
            PastHour(
                start = t,
                temperatureC = temps.getOrNull(i),
                precipMm = precip.getOrNull(i),
                snowCm = snow.getOrNull(i),
                // Open-Meteo's own liquid split: large-scale rain plus convective showers. (Total
                // precipitation minus snowfall/10 overstated rain, since snow's water equivalent
                // isn't a tenth of its depth.) Null only when the model sent neither.
                rainMm = rainOf(rain.getOrNull(i), showers.getOrNull(i)),
                windSpeedKph = wind.getOrNull(i),
                windGustKph = gust.getOrNull(i),
                windDirection = dir.getOrNull(i)?.let { Math.round(it).toInt() },
                humidity = hum.getOrNull(i)?.let { it / 100.0 },
                skyCover = cloud.getOrNull(i)?.let { it / 100.0 },
                condition = wmoCondition(codes.getOrNull(i)?.toInt()),
            )
        }
        return rows.takeLast(hours.coerceIn(1, 72))
    }

    private fun rainOf(rain: Double?, showers: Double?): Double? =
        if (rain == null && showers == null) null else (rain ?: 0.0) + (showers ?: 0.0)

    /** WMO 4679 codes → the contract's condition slugs (the few that matter for a recap). */
    internal fun wmoCondition(code: Int?): String = when (code) {
        null -> "unknown"
        0 -> "clear"
        1, 2 -> "mostly_cloudy"
        3 -> "overcast"
        45, 48 -> "fog"
        in 51..57, in 61..65, 80, 81, 82 -> "rain"
        in 66..67 -> "freezing_rain"
        in 71..77, 85, 86 -> "snow"
        in 95..99 -> "thunderstorms"
        else -> "unknown"
    }

    /** Rain and snow for the next two hours in 15-minute steps (mobile nowcast/Nowcast.kt). */
    suspend fun nowcast(upstream: Upstream, lat: Double, lon: Double): NowcastBody {
        val url = "$OPEN_METEO_BASE/v1/forecast?latitude=${"%.3f".format(Locale.ROOT, lat)}" +
            "&longitude=${"%.3f".format(Locale.ROOT, lon)}" +
            "&minutely_15=precipitation,snowfall&forecast_minutely_15=8&timeformat=unixtime"
        return parseNowcast(upstream.getJson(url))
    }

    fun parseNowcast(element: JsonElement): NowcastBody {
        val root = element.asObj() ?: throw ApiError.upstream("Open-Meteo sent an unexpected answer.")
        root.str("reason")?.let { throw ApiError.upstream("Open-Meteo: $it") }
        val m = root.obj("minutely_15") ?: return NowcastBody(emptyList(), emptyList(), emptyList())
        fun longs(key: String) = m.arr(key).orEmpty().mapNotNull { (it as? JsonPrimitive)?.longOrNull }
        fun doubles(key: String) = m.arr(key).orEmpty().map { (it as? JsonPrimitive)?.doubleOrNull ?: 0.0 }
        return NowcastBody(longs("time"), doubles("precipitation"), doubles("snowfall"))
    }

    /**
     * Sunrise and sunset per forecast day, in the place's own zone, as local wall time without
     * the offset (the contract's convention). Open-Meteo returns them as "2026-12-18T07:24"
     * when asked with `timezone=<zone>`.
     */
    suspend fun sunTimes(upstream: Upstream, lat: Double, lon: Double, zone: ZoneId): Map<String, Pair<String?, String?>> {
        val url = "$OPEN_METEO_BASE/v1/forecast?latitude=${"%.4f".format(Locale.ROOT, lat)}" +
            "&longitude=${"%.4f".format(Locale.ROOT, lon)}&daily=sunrise,sunset&forecast_days=8" +
            "&timezone=${URLEncoder.encode(zone.id, "UTF-8")}"
        return parseSunTimes(upstream.getJson(url))
    }

    fun parseSunTimes(element: JsonElement): Map<String, Pair<String?, String?>> {
        val daily = element.asObj()?.obj("daily") ?: return emptyMap()
        fun strings(key: String) = daily.arr(key).orEmpty().map { (it as? JsonPrimitive)?.content }
        val dates = strings("time")
        val sunrise = strings("sunrise")
        val sunset = strings("sunset")
        return dates.indices.mapNotNull { i ->
            val date = dates[i]?.substringBefore('T') ?: return@mapNotNull null
            date to (sunrise.getOrNull(i)?.takeIf { it.isNotBlank() } to sunset.getOrNull(i)?.takeIf { it.isNotBlank() })
        }.toMap()
    }

    /** CAMS air quality (mobile air/AirClients.kt's OpenMeteoAirClient): US AQI and UV anywhere. */
    suspend fun airCams(upstream: Upstream, lat: Double, lon: Double): AirBody {
        val url = "$AIR_QUALITY_BASE/v1/air-quality" +
            "?latitude=${"%.4f".format(Locale.ROOT, lat)}&longitude=${"%.4f".format(Locale.ROOT, lon)}" +
            "&current=us_aqi,us_aqi_pm2_5,us_aqi_ozone,uv_index&hourly=us_aqi,uv_index" +
            "&forecast_days=5&timezone=auto"
        return parseCams(upstream.getJson(url))
    }

    fun parseCams(element: JsonElement): AirBody {
        val root = element.asObj() ?: throw ApiError.upstream("Open-Meteo sent an unexpected answer.")
        root.str("reason")?.let { throw ApiError.upstream("Open-Meteo: $it") }
        val zone = root.str("timezone")?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneOffset.UTC
        val current = root.obj("current")?.let { c ->
            AirCurrent(
                time = c.str("time"),
                usAqi = c.dbl("us_aqi")?.toInt(),
                pm25Aqi = c.dbl("us_aqi_pm2_5")?.toInt(),
                ozoneAqi = c.dbl("us_aqi_ozone")?.toInt(),
                uvIndex = c.dbl("uv_index")?.let { round(it, 1) },
            )
        }
        val hourly = root.obj("hourly")
        fun strings(key: String) = hourly?.arr(key).orEmpty().map { (it as? JsonPrimitive)?.content.orEmpty() }
        fun numbers(key: String) = hourly?.arr(key).orEmpty().map { (it as? JsonPrimitive)?.doubleOrNull ?: 0.0 }
        val times = strings("time")
        val aqi = numbers("us_aqi")
        val uv = numbers("uv_index")
        // Daily peaks by the place's local date (CAMS answers in it with timezone=auto).
        val days = times.indices.mapNotNull { i ->
            val date = times[i].substringBefore('T').takeIf { it.length == 10 } ?: return@mapNotNull null
            date to aqi.getOrElse(i) { 0.0 }
        }.groupBy { it.first }
            .map { (date, values) -> AirDay(date, values.maxOf { it.second }.toInt()) }
            .sortedBy { it.date }
        return AirBody("cams", zone.id, current, days, AirHourly(times, aqi, uv))
    }

    /**
     * EPA AirNow (mobile air/AirClients.kt): official monitor AQI, preferred when a key is set.
     * Replaces CAMS' current and daily; the hourly series and UV stay CAMS' (AirNow has no hourly).
     */
    suspend fun airAirNow(upstream: Upstream, lat: Double, lon: Double, key: String, zone: ZoneId, cams: AirBody): AirBody {
        val today = LocalDate.now(zone)
        val current = runCatching {
            parseAirNowCurrent(
                upstream.getJson(airNowUrl("/aq/observation/latLong/current/", lat, lon, key)),
                zone,
            )
        }.getOrNull()
        val days = runCatching {
            parseAirNowForecast(upstream.getJson(airNowUrl("/aq/forecast/latLong/", lat, lon, key, today.toString())))
        }.getOrDefault(emptyList())
        if (current == null && days.isEmpty()) return cams
        return cams.copy(
            source = "airnow",
            current = mergeAirNowCurrent(cams.current, current),
            daily = days.ifEmpty { cams.daily },
        )
    }

    private fun airNowUrl(path: String, lat: Double, lon: Double, key: String, date: String? = null): String {
        val p = "${"%.4f".format(Locale.ROOT, lat)},${"%.4f".format(Locale.ROOT, lon)}"
        return AIRNOW_BASE + path +
            "?format=application/json&latitude=${p.substringBefore(",")}&longitude=${p.substringAfter(",")}" +
            "&distance=50" + (date?.let { "&date=$it" } ?: "") + "&API_KEY=${URLEncoder.encode(key, "UTF-8")}"
    }

    // Internal, not private: parseAirNowCurrent is testable like the other parsers.
    internal data class AirNowReading(val aqi: Int, val time: String?, val pm25: Int?, val ozone: Int?)
    /** The highest pollutant AQI at the nearest reporting area is the area's AQI. */
    internal fun parseAirNowCurrent(element: JsonElement, zone: ZoneId): AirNowReading? {
        val items = element as? JsonArray ?: return null
        val objects = items.mapNotNull { it.asObj() }.filter { (it.int("AQI") ?: -1) >= 0 }
        val best = objects.maxByOrNull { it.int("AQI")!! } ?: return null
        // AirNow reports the hour in local *standard* time ("EST" even in summer).
        val date = best.str("DateObserved")?.trim()?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        val hour = best.int("HourObserved")
        val standard = standardZone(best.str("LocalTimeZone"))
        val time = if (date != null && hour != null && standard != null) {
            runCatching {
                date.atTime(hour.coerceIn(0, 23), 0).atZone(standard).withZoneSameInstant(zone)
                    .format(WALL_TIME_SHORT)
            }.getOrNull()
        } else {
            null
        }
        return AirNowReading(
            aqi = best.int("AQI")!!,
            time = time,
            pm25 = objects.firstOrNull { it.str("ParameterName") == "PM2.5" }?.int("AQI"),
            ozone = objects.firstOrNull { it.str("ParameterName") == "O3" }?.int("AQI"),
        )
    }

    /** Fixed standard-time offsets for AirNow's zone abbreviations (as the mobile client carries). */
    private fun standardZone(abbreviation: String?): ZoneId? = when (abbreviation?.trim()?.uppercase(Locale.ROOT)) {
        "AST" -> ZoneOffset.ofHours(-4)
        "EST" -> ZoneOffset.ofHours(-5)
        "CST" -> ZoneOffset.ofHours(-6)
        "MST" -> ZoneOffset.ofHours(-7)
        "PST" -> ZoneOffset.ofHours(-8)
        "AKST" -> ZoneOffset.ofHours(-9)
        "HST" -> ZoneOffset.ofHours(-10)
        else -> null
    }

    private fun mergeAirNowCurrent(cams: AirCurrent?, now: AirNowReading?): AirCurrent? {
        if (now == null) return cams
        return AirCurrent(
            time = now.time ?: cams?.time,
            usAqi = now.aqi,
            pm25Aqi = now.pm25 ?: cams?.pm25Aqi,
            ozoneAqi = now.ozone ?: cams?.ozoneAqi,
            uvIndex = cams?.uvIndex,
        )
    }

    /** One entry per forecast day: the worst pollutant AQI that day. */
    fun parseAirNowForecast(element: JsonElement): List<AirDay> {
        val items = element as? JsonArray ?: return emptyList()
        return items.mapNotNull { it.asObj() }
            .groupBy { it.str("DateForecast")?.trim() }
            .mapNotNull { (date, entries) ->
                val aqi = entries.mapNotNull { it.int("AQI")?.takeIf { n -> n >= 0 } }.maxOrNull() ?: return@mapNotNull null
                date?.let { AirDay(it, aqi) }
            }
            .sortedBy { it.date }
    }
}

private val WALL_TIME_SHORT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm")
