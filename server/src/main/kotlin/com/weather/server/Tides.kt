package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

const val COOPS_BASE = "https://api.tidesandcurrents.noaa.gov"

@Serializable
data class TideStationOut(val id: String, val name: String, val distanceKm: Double)

@Serializable
data class TideEventOut(val t: String, val type: String, val heightM: Double)

@Serializable
data class TidesBody(val station: TideStationOut?, val waterTempC: Double?, val events: List<TideEventOut>)

/**
 * NOAA CO-OPS tides (mobile core/.../water/Water.kt): the nearest prediction station, its
 * high/low-water predictions from 13 h ago to 48 h ahead (so the tide right now can be worked
 * out, the same lookback the mobile client asks for), and water temperature where the station
 * has sensors. No station in the radius is a normal answer for inland places: station null.
 */
object Tides {
    /** The CO-OPS mdapi radius is in miles (mobile Water.kt's note); 25 mi ≈ 40 km. */
    private const val RADIUS_MILES = "25"
    private const val MAX_TIDE_KM = 40.0

    /** Hours of past predictions to fetch: enough to include the last high or low (mobile LOOKBACK_HOURS). */
    private const val LOOKBACK_HOURS = 13L

    /** 13 h back + 48 h forward (docs/server-api.md: range 61). */
    private const val RANGE_HOURS = "61"
    private const val APPLICATION = "SuperAwesomeMagicalWeather"

    internal class Station(val id: String, val name: String, val distanceKm: Double, val reference: Boolean)

    suspend fun tides(upstream: Upstream, lat: Double, lon: Double, now: Instant): TidesBody {
        val stations = upstream.getJson(
            "$COOPS_BASE/mdapi/prod/webapi/tidepredstations.json?lat=${"%.4f".format(Locale.ROOT, lat)}" +
                "&lon=${"%.4f".format(Locale.ROOT, lon)}&radius=$RADIUS_MILES",
        )
        val near = parseNearestStation(stations, lat, lon) ?: return TidesBody(null, null, emptyList())
        val begin = BEGIN.format(now.minusSeconds(LOOKBACK_HOURS * 3600L).atOffset(ZoneOffset.UTC)).replace(" ", "%20")
        val predictions = parsePredictions(
            upstream.getJson(
                "$COOPS_BASE/api/prod/datagetter?product=predictions&application=$APPLICATION&station=${near.id}" +
                    "&begin_date=$begin&range=$RANGE_HOURS&interval=hilo&datum=MLLW&units=metric&time_zone=gmt&format=json",
            ),
        )
        // Reference stations have sensors; subordinate ones are predictions only (mobile Water.kt).
        val temp = if (near.reference) {
            runCatching {
                parseLatestValue(
                    upstream.getJson(
                        "$COOPS_BASE/api/prod/datagetter?product=water_temperature&application=$APPLICATION" +
                            "&station=${near.id}&date=latest&units=metric&time_zone=gmt&format=json",
                    ),
                )
            }.getOrNull()
        } else {
            null
        }
        return TidesBody(
            station = TideStationOut(near.id, near.name, round(near.distanceKm, 1)!!),
            waterTempC = temp?.let { round(it, 1) },
            events = predictions,
        )
    }

    /** Nearest station within the radius; names come out as the contract shows, "The Battery, NY". */
    internal fun parseNearestStation(element: JsonElement, lat: Double, lon: Double): Station? =
        element.asObj()?.arr("stationList").orEmpty().mapNotNull { it.asObj() }.mapNotNull { o ->
            val stLat = o.dbl("lat")?.takeIf { it in -90.0..90.0 } ?: return@mapNotNull null
            val stLon = o.dbl("lon")?.takeIf { it in -180.0..180.0 } ?: return@mapNotNull null
            // Station ids go into a query string: digits only, like the mobile client's check.
            val id = o.str("stationId")?.takeIf { it.all(Char::isDigit) } ?: return@mapNotNull null
            val name = listOfNotNull(
                o.str("commonName") ?: o.str("stationName") ?: o.str("name") ?: id,
                o.str("state")?.takeIf { it.isNotBlank() },
            ).joinToString(", ")
            val distance = Units.distanceKm(lat, lon, stLat, stLon)
            if (distance > MAX_TIDE_KM) return@mapNotNull null
            Station(id, name, distance, reference = o.str("stationType") == "R")
        }.minByOrNull { it.distanceKm }

    /** hilo rows: {"t":"2026-12-18 23:54","type":"h","v":"2.314"} in the metric/GMT dialect. */
    fun parsePredictions(element: JsonElement): List<TideEventOut> {
        val root = element.asObj() ?: throw ApiError.upstream("The tide service sent an unexpected answer.")
        root.obj("error")?.str("message")?.let {
            // 200 with an error body is CO-OPS for "this call is wrong" (mobile parsePredictions).
            throw ApiError.upstream("The tide service refused the request: ${it.trim()}")
        }
        return root.arr("predictions").orEmpty().mapNotNull { e ->
            val o = e.asObj() ?: return@mapNotNull null
            val time = parseCoopsTime(o.str("t")) ?: return@mapNotNull null
            val v = o.str("v")?.toDoubleOrNull() ?: return@mapNotNull null
            TideEventOut(
                t = time.atOffset(ZoneOffset.UTC).format(INSTANT),
                type = if (o.str("type")?.equals("H", ignoreCase = true) == true) "high" else "low",
                heightM = round(v, 2)!!,
            )
        }
    }

    /** Latest of a datagetter series — the water temperature's single value (mobile parseLatestValue). */
    internal fun parseLatestValue(element: JsonElement): Double? =
        element.asObj()?.arr("data")?.firstOrNull()?.asObj()?.str("v")?.toDoubleOrNull()

    /** Accepts both CO-OPS dialects, "2026-12-18 23:54" and the compact "20261218 2354". */
    internal fun parseCoopsTime(text: String?): LocalDateTime? {
        val digits = text?.filter(Char::isDigit) ?: return null
        if (digits.length < 12) return null
        return runCatching {
            LocalDateTime.of(
                digits.substring(0, 4).toInt(), digits.substring(4, 6).toInt(), digits.substring(6, 8).toInt(),
                digits.substring(8, 10).toInt(), digits.substring(10, 12).toInt(),
            )
        }.getOrNull()
    }

    private val BEGIN: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMdd HH:mm").withZone(ZoneOffset.UTC)
    private val INSTANT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss'Z'")
}
