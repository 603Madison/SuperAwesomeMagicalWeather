package com.weather.server

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** Ported from the mobile core's model/Units.kt; the server's JSON is metric-only. */
object Units {
    fun fToC(f: Double) = (f - 32.0) * 5.0 / 9.0
    fun mphToKph(mph: Double) = mph * 1.609344
    fun msToKph(ms: Double) = ms * 3.6
    fun inchesToMm(inches: Double) = inches * 25.4

    // clientraw.txt speaks knots; Cumulus realtime.txt may declare inHg (mobile model/Units.kt).
    fun knotsToKph(kn: Double) = kn * 1.852
    fun inHgToHpa(inHg: Double) = inHg * 33.8638866667

    /**
     * Great-circle distance, the mobile model/GeoPoint.kt haversine: tides, rivers and the
     * outlook ports all sort and cut candidates by it.
     */
    fun distanceKm(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2).let { it * it } +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2).let { it * it }
        return 6371.0 * 2 * atan2(sqrt(a), sqrt(1 - a))
    }

    // USGS reports in US customary units; the server's JSON is metric-only (docs/server-api.md).
    fun ftToM(ft: Double) = ft * 0.3048
    fun cfsToCms(cfs: Double) = cfs * 0.028316846592

    private val COMPASS = listOf(
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
    )

    fun compassToDegrees(text: String?): Double? {
        val index = COMPASS.indexOf(text?.trim()?.uppercase() ?: return null)
        return if (index < 0) null else index * 22.5
    }

    /**
     * Apparent temperature using the NWS heat index (warm) and wind chill (cold)
     * formulas, matching what api.weather.gov reports for observations.
     */
    fun feelsLikeC(tempC: Double, humidityPercent: Double?, windKph: Double?): Double {
        val tempF = tempC * 9.0 / 5.0 + 32.0
        val windMph = windKph?.let { it / 1.609344 } ?: 0.0
        if (tempF <= 50.0 && windMph > 3.0) {
            val v = windMph.pow(0.16)
            return fToC(35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v)
        }
        if (tempF >= 80.0 && humidityPercent != null) {
            val rh = humidityPercent
            var hi = -42.379 + 2.04901523 * tempF + 10.14333127 * rh - 0.22475541 * tempF * rh -
                0.00683783 * tempF * tempF - 0.05481717 * rh * rh + 0.00122874 * tempF * tempF * rh +
                0.00085282 * tempF * rh * rh - 0.00000199 * tempF * tempF * rh * rh
            if (rh < 13.0 && tempF in 80.0..112.0) {
                hi -= ((13.0 - rh) / 4.0) * sqrt((17.0 - abs(tempF - 95.0)) / 17.0)
            } else if (rh > 85.0 && tempF in 80.0..87.0) {
                hi += ((rh - 85.0) / 10.0) * ((87.0 - tempF) / 5.0)
            }
            return fToC(hi)
        }
        return tempC
    }

    /** Relative humidity from temperature and dew point (inverse Magnus). */
    fun humidityPercent(tempC: Double, dewpointC: Double): Double {
        val a = 17.625
        val b = 243.04
        return (100.0 * exp(a * dewpointC / (b + dewpointC)) / exp(a * tempC / (b + tempC)))
            .coerceIn(0.0, 100.0)
    }

    /** Magnus-formula dew point (mobile model/Units.kt): fills what a station doesn't report. */
    fun dewpointC(tempC: Double, humidityPercent: Double): Double? {
        if (humidityPercent <= 0.0 || humidityPercent > 100.0) return null
        val a = 17.625
        val b = 243.04
        val gamma = ln(humidityPercent / 100.0) + a * tempC / (b + tempC)
        return b * gamma / (a - gamma)
    }
}
