package com.weather.server

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Base64
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The WeeWX / weather-station current source (docs/server-api.md, SAMW_WEEWX_*). Ported from the
 * mobile core's weewx/WeeWxClient.kt + WeeWxParsers.kt + WeeWxModels.kt onto the server's Upstream
 * client: same auto-detection, same three formats, same unit quirks, same freshness rule. Any
 * problem with the station is an exception the current route swallows to fall back to NWS — a
 * dead home station never breaks the page, exactly like the mobile repo.
 */
enum class WeeWxFormat { NORTHVANE_JSON, CUMULUS_REALTIME, CLIENTRAW, AUTO }

/** A station reading, always metric (the mobile core's CurrentConditions, station-sourced subset). */
data class WeeWxReading(
    val observedAt: Instant?,
    val stationName: String,
    val temperatureC: Double? = null,
    val feelsLikeC: Double? = null,
    val dewpointC: Double? = null,
    val humidityPercent: Double? = null,
    val windSpeedKph: Double? = null,
    val windGustKph: Double? = null,
    val windDirectionDeg: Double? = null,
    val pressureHpa: Double? = null,
    val rainRateMmPerHour: Double? = null,
    val rainTodayMm: Double? = null,
    val uvIndex: Double? = null,
    val solarRadiationWm2: Double? = null,
)

/** Anything that makes the local station unusable as a source: format, HTTP status, staleness. */
class WeeWxException(message: String) : Exception(message)

object WeeWxParsers {

    /** Auto-detection, verbatim from mobile's detect(): a leading "12345 " means clientraw. */
    fun detect(body: String): WeeWxFormat {
        val t = body.trimStart()
        return when {
            t.startsWith("{") -> WeeWxFormat.NORTHVANE_JSON
            t.startsWith("12345 ") -> WeeWxFormat.CLIENTRAW
            else -> WeeWxFormat.CUMULUS_REALTIME
        }
    }

    fun parse(
        body: String,
        format: WeeWxFormat,
        stationName: String,
        zone: ZoneId,
        lastModified: Instant?,
        now: Instant,
    ): WeeWxReading {
        val resolved = if (format == WeeWxFormat.AUTO) detect(body) else format
        val parsed = when (resolved) {
            WeeWxFormat.NORTHVANE_JSON -> parseNorthvaneJson(body, stationName)
            WeeWxFormat.CUMULUS_REALTIME -> parseRealtime(body, stationName, zone)
            WeeWxFormat.CLIENTRAW -> parseClientRaw(body, stationName, lastModified ?: now)
            WeeWxFormat.AUTO -> error("unreachable")
        }
        if (parsed.temperatureC == null && parsed.humidityPercent == null && parsed.windSpeedKph == null) {
            throw WeeWxException("Station data contained no readings")
        }
        return withDerivedFields(parsed)
    }

    /** Fill dew point and feels-like when the station doesn't report them (mobile's rule). */
    private fun withDerivedFields(c: WeeWxReading): WeeWxReading {
        val t = c.temperatureC ?: return c
        val dew = c.dewpointC ?: c.humidityPercent?.let { Units.dewpointC(t, it) }
        val feels = c.feelsLikeC ?: Units.feelsLikeC(t, c.humidityPercent, c.windSpeedKph)
        return c.copy(dewpointC = dew, feelsLikeC = feels)
    }

    /**
     * Output of the `weewx/skins/Northvane` template shipped with this app; values are already
     * metric. The skin carries no sky condition, so icon/condition come from the NWS partner
     * (mobile's chooseCurrent supplements exactly the same way).
     */
    fun parseNorthvaneJson(body: String, stationName: String): WeeWxReading {
        val o = runCatching { LenientJson.parseToJsonElement(body).asObj() }.getOrNull()
            ?: throw WeeWxException("Station JSON could not be parsed")
        if (o.long("northvane_format") == null) {
            throw WeeWxException("JSON is not in the SuperAwesomeMagicalWeather template format (see weewx/README.md)")
        }
        val heatIndex = o.dbl("heatindex_C")
        val windChill = o.dbl("windchill_C")
        val temperature = o.dbl("outTemp_C")
        return WeeWxReading(
            observedAt = o.long("time")?.let(Instant::ofEpochSecond),
            stationName = o.str("station")?.takeIf { it.isNotBlank() } ?: stationName,
            temperatureC = temperature,
            feelsLikeC = when {
                temperature == null -> null
                heatIndex != null && heatIndex > temperature + 0.5 -> heatIndex
                windChill != null && windChill < temperature - 0.5 -> windChill
                else -> null
            },
            dewpointC = o.dbl("dewpoint_C"),
            humidityPercent = o.dbl("outHumidity"),
            windSpeedKph = o.dbl("windSpeed_kph"),
            windGustKph = o.dbl("windGust_kph"),
            windDirectionDeg = o.dbl("windDir"),
            pressureHpa = o.dbl("barometer_hPa"),
            rainRateMmPerHour = o.dbl("rainRate_mmph"),
            rainTodayMm = o.dbl("dayRain_mm"),
            uvIndex = o.dbl("UV"),
            solarRadiationWm2 = o.dbl("radiation"),
        )
    }

    private fun field(fields: List<String>, index: Int): Double? =
        fields.getOrNull(index)?.replace(',', '.')?.toDoubleOrNull()?.takeIf { it.isFinite() }

    /**
     * Cumulus realtime.txt (as written by the weewx-crt extension): space separated, with units
     * declared in fields 13-16, so no guessing needed. Its timestamp is station-local wall time:
     * read in the place's zone, the mobile parser's interpretation.
     */
    fun parseRealtime(body: String, stationName: String, zone: ZoneId): WeeWxReading {
        val f = body.trim().split(Regex("\\s+"))
        if (f.size < 17) throw WeeWxException("realtime.txt has too few fields (${f.size})")
        val windUnit = f[13].lowercase()
        val tempUnit = f[14].uppercase().trimStart('°')
        val pressUnit = f[15].lowercase()
        val rainUnit = f[16].lowercase()

        fun temp(i: Int) = field(f, i)?.let { if (tempUnit == "F") Units.fToC(it) else it }
        fun wind(i: Int) = field(f, i)?.let {
            when {
                windUnit.startsWith("mph") -> Units.mphToKph(it)
                windUnit.startsWith("m/s") -> Units.msToKph(it)
                windUnit.startsWith("kt") || windUnit.startsWith("knot") -> Units.knotsToKph(it)
                else -> it
            }
        }
        fun rain(i: Int) = field(f, i)?.let { if (rainUnit == "in") Units.inchesToMm(it) else it }
        val pressure = field(f, 10)?.let {
            when (pressUnit) {
                "in", "inhg" -> Units.inHgToHpa(it)
                "kpa" -> it * 10.0
                else -> it
            }
        }

        val observedAt = runCatching {
            val date = LocalDate.parse(f[0].replace('-', '/').replace('.', '/'), DateTimeFormatter.ofPattern("dd/MM/yy"))
            date.atTime(LocalTime.parse(f[1])).atZone(zone).toInstant()
        }.getOrNull()

        return WeeWxReading(
            observedAt = observedAt,
            stationName = stationName,
            temperatureC = temp(2),
            humidityPercent = field(f, 3),
            dewpointC = temp(4),
            windSpeedKph = wind(5),
            windGustKph = wind(40) ?: wind(6),
            windDirectionDeg = field(f, 7),
            rainRateMmPerHour = rain(8),
            rainTodayMm = rain(9),
            pressureHpa = pressure,
            feelsLikeC = temp(54),
            uvIndex = field(f, 43),
            solarRadiationWm2 = field(f, 45),
        )
    }

    /**
     * clientraw.txt (Weather Display format, e.g. from weewx-clientraw). Units are fixed by the
     * format: knots, °C, hPa, mm, rain rate in mm/min. Its timestamp has no zone or year, so the
     * HTTP Last-Modified time is used — the mobile parser's interpretation, kept identical here.
     */
    fun parseClientRaw(body: String, stationName: String, observedAt: Instant): WeeWxReading {
        val f = body.trim().split(Regex("\\s+"))
        if (f.size < 11 || f[0] != "12345") throw WeeWxException("Not a clientraw.txt file")
        val name = f.getOrNull(32)
            ?.substringBeforeLast('-')
            ?.replace('_', ' ')
            ?.takeIf { it.isNotBlank() }
        return WeeWxReading(
            observedAt = observedAt,
            stationName = name ?: stationName,
            windSpeedKph = field(f, 1)?.let(Units::knotsToKph),
            windGustKph = field(f, 2)?.let(Units::knotsToKph),
            windDirectionDeg = field(f, 3),
            temperatureC = field(f, 4),
            humidityPercent = field(f, 5),
            pressureHpa = field(f, 6),
            rainTodayMm = field(f, 7),
            rainRateMmPerHour = field(f, 10)?.let { it * 60.0 },
            dewpointC = field(f, 72),
        )
    }
}

/** The station fetch, mirroring mobile's WeeWxClient.fetch onto [Upstream.getText]. */
object WeeWx {
    private val HEADER_NAME = Regex("^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$")

    suspend fun fetch(
        upstream: Upstream,
        config: ServerConfig,
        zoneProvider: suspend () -> ZoneId = { ZoneId.systemDefault() },
        now: Instant = Instant.now(),
    ): WeeWxReading {
        val url = config.weewxUrl ?: throw WeeWxException("No station URL configured")
        val headers = mutableMapOf<String, String>()
        when (config.weewxAuth) {
            "none" -> Unit
            "basic" -> headers["Authorization"] = "Basic " + Base64.getEncoder()
                .encodeToString("${config.weewxUser.orEmpty()}:${config.weewxSecret.orEmpty()}".toByteArray())
            "bearer" -> headers["Authorization"] = "Bearer ${config.weewxSecret.orEmpty()}"
            "header" -> {
                val name = config.weewxHeader?.trim().orEmpty()
                if (!HEADER_NAME.matches(name)) throw WeeWxException("Invalid custom header name")
                headers[name] = config.weewxSecret.orEmpty()
            }
        }
        // Mobile sends the same Accept and caps the body at 512 KB (weewx/WeeWxClient.kt).
        val response = upstream.getText(
            url,
            accept = "application/json, text/plain, */*",
            headers = headers,
            maxBytes = Upstream.MAX_TEXT_BYTES,
        )
        when (response.code) {
            in 200..299 -> Unit
            401, 403 -> throw WeeWxException("Your WeeWX server rejected the credentials")
            else -> throw WeeWxException("Your WeeWX server answered HTTP ${response.code}")
        }
        // Only realtime.txt reads the place's zone; the grid lookup waits for that detection.
        val format = WeeWxParsers.detect(response.body)
        val zone = if (format == WeeWxFormat.CUMULUS_REALTIME) zoneProvider() else ZoneId.of("UTC")
        val parsed = WeeWxParsers.parse(response.body, format, config.weewxName, zone, response.lastModified, now)
        return withAgeChecked(parsed, response.lastModified, config, now)
    }

    /**
     * Mobile's freshness gate: without an observed time the Last-Modified header stands in, and
     * anything older than SAMW_WEEWX_MAX_AGE_MIN makes the station "unavailable" (NWS takes over).
     */
    fun withAgeChecked(reading: WeeWxReading, lastModified: Instant?, config: ServerConfig, now: Instant): WeeWxReading {
        val observed = reading.observedAt ?: lastModified ?: now
        val age = Duration.between(observed, now)
        if (age > Duration.ofMinutes(config.weewxMaxAgeMin.toLong())) {
            throw WeeWxException("Local station data is ${age.toMinutes()} minutes old")
        }
        return reading.copy(observedAt = observed)
    }
}

/**
 * Port of the mobile core's util/Solar.kt day/night rule for local stations: WeatherRepository
 * recomputes isDaytime from the sun's position for WEEWX-sourced readings, because a private
 * station reports no sky condition and NWS's observation icon may describe another airport.
 */
object Solar {
    private const val HORIZON_DEG = -0.833 // refraction + solar disc radius

    fun elevationDegrees(latitude: Double, longitude: Double, instant: Instant): Double {
        val jd = instant.epochSecond / 86400.0 + 2440587.5
        val n = jd - 2451545.0
        val meanLongitude = normalizeDegrees(280.460 + 0.9856474 * n)
        val meanAnomaly = Math.toRadians(normalizeDegrees(357.528 + 0.9856003 * n))
        val eclipticLongitude = Math.toRadians(
            meanLongitude + 1.915 * sin(meanAnomaly) + 0.020 * sin(2 * meanAnomaly),
        )
        val obliquity = Math.toRadians(23.439 - 0.0000004 * n)
        val rightAscension = atan2(cos(obliquity) * sin(eclipticLongitude), cos(eclipticLongitude))
        val declination = asin(sin(obliquity) * sin(eclipticLongitude))
        val gmstHours = normalize(18.697374558 + 24.06570982441908 * n, 24.0)
        val hourAngle = Math.toRadians(gmstHours * 15.0 + longitude) - rightAscension
        val lat = Math.toRadians(latitude)
        val elevation = asin(sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle))
        return Math.toDegrees(elevation)
    }

    fun isDaylight(latitude: Double, longitude: Double, instant: Instant): Boolean =
        elevationDegrees(latitude, longitude, instant) > HORIZON_DEG

    private fun normalizeDegrees(v: Double) = normalize(v, 360.0)
    private fun normalize(v: Double, range: Double) = ((v % range) + range) % range
}
