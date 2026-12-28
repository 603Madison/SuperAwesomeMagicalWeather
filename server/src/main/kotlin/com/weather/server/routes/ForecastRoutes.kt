package com.weather.server.routes

import com.weather.server.ApiError
import com.weather.server.CacheTtl
import com.weather.server.IconOut
import com.weather.server.MergedDay
import com.weather.server.NwsApi
import com.weather.server.NwsGridData
import com.weather.server.OpenMeteo
import com.weather.server.Params
import com.weather.server.Period
import com.weather.server.Services
import com.weather.server.TextAmounts
import com.weather.server.Units
import com.weather.server.fraction
import com.weather.server.localWallTime
import com.weather.server.round
import com.weather.server.toInt
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.serialization.Serializable
import java.time.Duration
import java.time.ZoneId

@Serializable
data class HourlyEntry(
    val start: String,
    val isDay: Boolean,
    val text: String?,
    val icon: IconOut?,
    val condition: String,
    val temperatureC: Double?,
    val feelsLikeC: Double?,
    val precipProb: Int?,
    val precipMm: Double?,
    val snowCm: Double?,
    val iceMm: Double?,
    val windSpeedKph: Double?,
    val windGustKph: Double?,
    val windDirection: Int?,
    val humidity: Double?,
    val dewpointC: Double?,
    val skyCover: Double?,
    val thunderProb: Int?,
)

@Serializable
data class DayPart(
    val text: String?,
    val icon: IconOut?,
    val condition: String,
    val windSpeedKph: Double?,
    val windGustKph: Double?,
    val windDirection: Int?,
    val precipMm: Double?,
)

@Serializable
data class DailyEntry(
    val date: String,
    val sunrise: String?,
    val sunset: String?,
    val highC: Double?,
    val lowC: Double?,
    val pop: Int?,
    val precipMm: Double?,
    val snowCm: Double?,
    val iceMm: Double?,
    val maxGustKph: Double?,
    /** Sustained wind max (contract, for the ported OutageEstimator): the day's hourly periods
     *  when they cover it, else the higher of the day/night periods' own wind. */
    val windMaxKph: Double?,
    val thunderProb: Int?,
    val humidityRange: List<Double>?,
    val cloudRange: List<Double>?,
    val day: DayPart?,
    val night: DayPart?,
)

@Serializable
data class ForecastBody(
    val timeZone: String,
    val hourly: List<HourlyEntry>,
    val daily: List<DailyEntry>,
    /** Only when requested with ?past=N (the storm-recap mode): the last N hours before now,
     * oldest first, Open-Meteo analysis — model estimates, not a station log. */
    val past: List<com.weather.server.PastHour>? = null,
)

/**
 * GET /api/forecast — hourly and daily in one call, both driven from the same NWS grid point,
 * the hourly enriched with the numeric gridpoint series on the validTime join (mobile GridData.kt).
 * Cached 10 minutes, the mobile app's full-forecast throttle.
 */
fun Route.forecastRoutes(services: Services) {
    get("/api/forecast") {
        val lat = Params.lat(call.request.queryParameters["lat"])
        val lon = Params.lon(call.request.queryParameters["lon"])
        // ?past=N (1..48): append the recap series. Separate cache key so the plain forecast
        // (the hot one) never waits on the extra upstream hop.
        val past = (call.request.queryParameters["past"]?.toIntOrNull() ?: 0).coerceIn(0, 48)
        val key = Params.key(lat, lon)
        call.respond(
            services.cache.getOrLoad(if (past > 0) "forecast:$key:past" else "forecast:$key", CacheTtl.FORECAST_MS) {
                buildForecast(services, lat, lon, pastHours = if (past > 0) past else 0)
            },
        )
    }
}

private val HOUR = Duration.ofHours(1)

internal suspend fun buildForecast(services: Services, lat: Double, lon: Double, pastHours: Int = 0): ForecastBody {
    val place = resolvePlace(services, lat, lon)
    val point = place.point ?: throw ApiError.noCoverage("This place is outside the National Weather Service's grid.")
    val zone = NwsApi.zoneOf(point)

    val hourly = NwsApi.hourlyPeriods(services.upstream, point).take(36)
    val merged = NwsApi.mergeDays(NwsApi.dailyPeriods(services.upstream, point), zone)
    // Numbers and sun times are garnish: when they fail the fields stay null, like the mobile app.
    val grid: NwsGridData? = runCatching { NwsApi.gridData(services.upstream, point) }.getOrNull()
    val sun = runCatching { OpenMeteo.sunTimes(services.upstream, lat, lon, zone) }.getOrDefault(emptyMap())
    if (hourly.isEmpty() && merged.isEmpty()) {
        throw ApiError.upstream("The forecast service sent no periods for this place.")
    }

    // The recap series is garnish like the grid: an Open-Meteo hiccup leaves it null, never 502s.
    val past = if (pastHours > 0) runCatching { OpenMeteo.pastHours(services.upstream, lat, lon, zone, pastHours) }.getOrNull() else null

    return ForecastBody(
        timeZone = zone.id,
        hourly = hourly.map { it.toHourlyEntry(grid) },
        daily = merged.map { it.toDailyEntry(hourly, grid, zone, sun) },
        past = past,
    )
}

private fun Period.toHourlyEntry(grid: NwsGridData?): HourlyEntry {
    val t = start.toInstant()
    val end = t.plus(HOUR)
    val gust = grid?.windGust?.at(t)
    return HourlyEntry(
        start = start.localWallTime(),
        isDay = iconIsDay,
        text = shortForecast,
        icon = icon,
        condition = condition.slug,
        temperatureC = round(temperatureC, 1),
        feelsLikeC = round(grid?.apparentTemperature?.at(t), 1),
        precipProb = precipitationChance,
        precipMm = round(grid?.precipitation?.sum(t, end), 2),
        snowCm = grid?.snow?.sum(t, end)?.let { round(it / 10.0, 1) },
        iceMm = round(grid?.ice?.sum(t, end), 2),
        windSpeedKph = round(windKph, 1),
        // A gust below the steady wind is a reporting slip; keep the higher number (mobile does).
        windGustKph = gust?.let { round(it.coerceAtLeast(windKph ?: 0.0), 1) },
        windDirection = toInt(grid?.windDirection?.at(t) ?: NwsApi.windDirectionDegrees(windDirection)),
        humidity = fraction(humidityPercent ?: grid?.humidity?.at(t)),
        dewpointC = round(dewpointC ?: grid?.dewpoint?.at(t), 1),
        skyCover = fraction(grid?.skyCover?.at(t)),
        thunderProb = toInt(grid?.thunderChance?.at(t)),
    )
}

internal fun MergedDay.toDailyEntry(hourly: List<Period>, grid: NwsGridData?, zone: ZoneId, sun: Map<String, Pair<String?, String?>>): DailyEntry {
    // NWS pairs a day with the following night, so each day covers 06:00 to 06:00 local (GridData.kt).
    val from = date.atTime(6, 0).atZone(zone).toInstant()
    val to = from.plus(Duration.ofHours(24))
    val (sunrise, sunset) = sun[date.toString()] ?: (null to null)
    // The contract's four new fields derive from the day's hourly periods and grid series (the
    // mobile 7-day expander); the grid covers all seven days while periods stop at 36 h,
    // so humidity samples both sources and only samples that exist produce a range.
    val inDay = hourly.filter { !it.start.toInstant().isBefore(from) && it.start.toInstant().isBefore(to) }
    // Grid numbers win; the period prose fills what the grid leaves null or zeroed (TextAmounts).
    val text = TextAmounts.parse(day?.detailedForecast, night?.detailedForecast)
    val gridPrecip = grid?.precipitation?.sum(from, to)
    val gridSnow = grid?.snow?.sum(from, to)
    val gridIce = grid?.ice?.sum(from, to)
    return DailyEntry(
        date = date.toString(),
        sunrise = sunrise,
        sunset = sunset,
        highC = round(day?.temperatureC, 1),
        lowC = round(night?.temperatureC, 1),
        pop = listOfNotNull(day?.precipitationChance, night?.precipitationChance).maxOrNull(),
        precipMm = pick(gridPrecip, text.rain?.map(Units::inchesToMm))?.let { round(it, 2) },
        snowCm = pick(gridSnow, text.snow?.map(Units::inchesToMm))?.let { round(it / 10.0, 1) },
        iceMm = pick(gridIce, text.ice?.map(Units::inchesToMm))?.let { round(it, 2) },
        maxGustKph = round(grid?.windGust?.max(from, to) ?: text.gustMph?.let { Units.mphToKph(it) }, 1),
        // Contract: sustained max, hourly periods when they cover the day, else the day/night winds.
        windMaxKph = round(
            inDay.mapNotNull { it.windKph }.maxOrNull() ?: listOfNotNull(day?.windKph, night?.windKph).maxOrNull(),
            1,
        ),
        thunderProb = toInt(grid?.thunderChance?.max(from, to)),
        humidityRange = rangeOf(
            inDay.mapNotNull { fraction(it.humidityPercent ?: grid?.humidity?.at(it.start.toInstant())) } +
                grid?.humidity?.values(from, to).orEmpty().mapNotNull { fraction(it) },
        ),
        cloudRange = rangeOf(grid?.skyCover?.values(from, to).orEmpty().mapNotNull { fraction(it) }),
        day = day?.toPart(grid),
        night = night?.toPart(grid),
    )
}

/**
 * Grid numbers win when present. A null grid series (no data) defers to the prose's best
 * estimate, and an explicit zero defers to the prose only when the prose promises more than
 * nothing (the Barrington case: a grid all-zero qPF against "between 1 and 2 inches", floor
 * 1 in). A zero agrees with "less than a tenth of an inch" (floor 0) and stays zero, as does a
 * zero with no prose, which is itself the answer ("no ice accumulation"). Core's
 * GridData.enrichFromText fill() applies the same rule.
 */
internal fun pick(gridValue: Double?, text: TextAmounts.Stated?): Double? = when {
    text == null -> gridValue
    gridValue == null -> text.best
    gridValue == 0.0 && text.floor > 0.0 -> text.best
    else -> gridValue
}

/** The contract's [low, high] pair for a day, or null when nothing was sampled. */
internal fun rangeOf(samples: List<Double>): List<Double>? =
    samples.minOrNull()?.let { low -> listOf(low, samples.maxOrNull() ?: low) }

private fun Period.toPart(grid: NwsGridData?): DayPart {
    val t = start.toInstant()
    val until = (end ?: start.plusHours(12)).toInstant()
    val gust = grid?.windGust?.max(t, until)
    val gridPrecip = grid?.precipitation?.sum(t, until)
    val text = TextAmounts.parse(detailedForecast)
    return DayPart(
        text = shortForecast,
        icon = icon,
        condition = condition.slug,
        windSpeedKph = round(windKph, 1),
        // Same rule as the hourly entries: a gust below the wind is a reporting slip (mobile does).
        windGustKph = (gust ?: text.gustMph?.let { Units.mphToKph(it) })
            ?.let { round(it.coerceAtLeast(windKph ?: 0.0), 1) },
        windDirection = toInt(NwsApi.windDirectionDegrees(windDirection)),
        precipMm = pick(gridPrecip, text.rain?.map(Units::inchesToMm))?.let { round(it, 2) },
    )
}
