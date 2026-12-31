package com.weather.server

import kotlinx.serialization.json.JsonElement

const val OWM_BASE = "https://api.openweathermap.org"

/**
 * OpenWeatherMap only as the mobile app uses it: the fallback source outside NWS coverage when
 * SAMW_OWM_KEY is set (core/owm/OwmParsers.kt). The NWS-shaped icon codes are mapped from OWM's
 * own icon ids so the SPA draws the same glyphs everywhere.
 */
object Owm {
    suspend fun current(upstream: Upstream, lat: Double, lon: Double, apiKey: String): Observed =
        parseCurrent(upstream.getJson(currentUrl(lat, lon, apiKey)))

    /** OWM's current-weather call takes `lat`/`lon` (as core's OwmClient sends them), metric units. */
    internal fun currentUrl(lat: Double, lon: Double, apiKey: String): String =
        "$OWM_BASE/data/2.5/weather?lat=${"%.4f".format(java.util.Locale.ROOT, lat)}" +
            "&lon=${"%.4f".format(java.util.Locale.ROOT, lon)}&units=metric&appid=${apiKey.replace(Regex("[^A-Za-z0-9-]"), "")}"

    fun parseCurrent(element: JsonElement): Observed {
        val o = element.asObj() ?: throw ApiError.upstream("OpenWeatherMap sent an unexpected answer.")
        val main = o.obj("main") ?: throw ApiError.upstream("OpenWeatherMap sent no readings.")
        val w = o.arr("weather")?.firstOrNull()?.asObj()
        val wind = o.obj("wind")
        val temp = main.dbl("temp")
        val humidity = main.dbl("humidity")
        val icon = w?.str("icon")
        val condition = conditionFor(w?.int("id"))
        return Observed(
            observedAt = o.long("dt")?.let { java.time.Instant.ofEpochSecond(it).toString() },
            stationName = o.str("name"),
            text = w?.str("description")?.replaceFirstChar { it.titlecase(java.util.Locale.ROOT) },
            icon = icon?.let { iconOut(it) },
            condition = condition,
            isDaytime = icon?.endsWith("n") != true,
            temperatureC = temp,
            feelsLikeC = main.dbl("feels_like"),
            dewpointC = if (temp != null && humidity != null) {
                // Magnus dew point, as the mobile parser derives it (OWM doesn't report one).
                val a = 17.625
                val b = 243.04
                val gamma = kotlin.math.ln(humidity / 100.0) + a * temp / (b + temp)
                b * gamma / (a - gamma)
            } else {
                null
            },
            humidityPercent = humidity,
            windSpeedKph = wind?.dbl("speed")?.let(Units::msToKph),
            windGustKph = wind?.dbl("gust")?.let(Units::msToKph),
            windDirectionDeg = wind?.dbl("deg"),
            pressureHpa = main.dbl("pressure"),
            visibilityKm = o.dbl("visibility")?.div(1000.0),
            precipitationMm = o.obj("rain")?.dbl("1h"),
        )
    }

    /** OWM condition ids (https://openweathermap.org/weather-conditions), mobile parity. */
    fun conditionFor(id: Int?): Condition = when (id) {
        null -> Condition.UNKNOWN
        in 200..232 -> Condition.THUNDERSTORM
        in 300..321 -> Condition.DRIZZLE
        500, 501 -> Condition.RAIN
        in 502..504 -> Condition.HEAVY_RAIN
        511 -> Condition.FREEZING_RAIN
        in 520..531 -> Condition.SHOWERS
        in 611..613 -> Condition.SLEET
        615, 616 -> Condition.RAIN_SNOW
        in 600..622 -> Condition.SNOW
        701, 741 -> Condition.FOG
        711 -> Condition.SMOKE
        721 -> Condition.HAZE
        731, 751, 761, 762 -> Condition.DUST
        771 -> Condition.WINDY
        781 -> Condition.TORNADO
        800 -> Condition.CLEAR
        801 -> Condition.MOSTLY_CLEAR
        802 -> Condition.PARTLY_CLOUDY
        803 -> Condition.MOSTLY_CLOUDY
        804 -> Condition.OVERCAST
        else -> Condition.UNKNOWN
    }

    /** OWM's "04n" style icon onto the NWS code set the SPA's icon renderer speaks. */
    fun iconOut(owmIcon: String): IconOut {
        val code = when (owmIcon.take(2)) {
            "01" -> "skc"
            "02" -> "few"
            "03" -> "sct"
            "04" -> "ovc"
            "09", "10" -> "rain"
            "11" -> "tsra"
            "13" -> "snow"
            "50" -> "fog"
            else -> "bkn"
        }
        return IconOut(isDay = !owmIcon.endsWith("n"), codes = listOf(IconCodeOut(code, null)))
    }
}
