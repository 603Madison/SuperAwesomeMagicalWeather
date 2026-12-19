package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.doubleOrNull
import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.cos

const val USGS_BASE = "https://api.waterdata.usgs.gov/ogcapi/v0"

@Serializable
data class GageOut(
    val id: String,
    val name: String,
    val distanceKm: Double,
    val stageM: Double?,
    val stageChange6hM: Double?,
    val dischargeCms: Double?,
    val waterTempC: Double?,
    val observedAt: String?,
)

@Serializable
data class RiversBody(val gages: List<GageOut>)

/**
 * USGS stream gauges (mobile core/.../water/Water.kt): the OGC "latest-continuous" feed in a
 * box around the place, grouped per gauge, nearest first, max 6, with the 6-hour stage change
 * for the two closest. USGS answers in feet and cubic feet per second — the server's JSON is
 * metric-only (docs/server-api.md), so everything converts at this boundary.
 */
object Rivers {
    private const val DISCHARGE = "00060"
    private const val GAGE_HEIGHT = "00065"
    private const val WATER_TEMP = "00010"
    private const val MAX_GAGES = 6

    /** Half-box size; degrees via the 1 deg ≈ 111 km rule the contract fixes for the bbox. */
    private const val BOX_KM = 25.0

    /** Many gauges in a bbox are retired or silent; two days is the mobile freshness cut. */
    private val MAX_AGE: Duration = Duration.ofDays(2)

    /** Values are metric already: [parseLatest] converts each reading by its reported unit. */
    internal class Site(
        val id: String,
        val distanceKm: Double,
        val stageM: Double?,
        val dischargeCms: Double?,
        val waterTempC: Double?,
        val observedAt: Instant?,
    )

    suspend fun report(upstream: Upstream, cache: TtlCache, lat: Double, lon: Double, now: Instant): RiversBody {
        val dLat = BOX_KM / 111.0
        // A degree of longitude shrinks with latitude; the cos clamp is the mobile AcisClient's.
        val dLon = BOX_KM / (111.0 * cos(Math.toRadians(lat)).coerceAtLeast(0.2))
        val bbox = "%.3f,%.3f,%.3f,%.3f".format(Locale.ROOT, lon - dLon, lat - dLat, lon + dLon, lat + dLat)
        val items = upstream.getJson(
            "$USGS_BASE/collections/latest-continuous/items?f=json&bbox=$bbox" +
                "&parameter_code=$DISCHARGE,$GAGE_HEIGHT,$WATER_TEMP&limit=200",
        )
        val sites = parseLatest(items, lat, lon, now).take(MAX_GAGES)
        val gages = sites.mapIndexed { index, site ->
            GageOut(
                id = site.id.removePrefix("USGS-"),
                name = runCatching { siteName(upstream, cache, site.id) }.getOrNull() ?: site.id.removePrefix("USGS-"),
                distanceKm = round(site.distanceKm, 1)!!,
                stageM = round(site.stageM, 2),
                // Only the nearest two: six 6-hour series would be noise (and four more calls).
                stageChange6hM = if (index < 2 && site.stageM != null) stageChange6h(upstream, site.id) else null,
                dischargeCms = round(site.dischargeCms, 1),
                waterTempC = round(site.waterTempC, 1),
                observedAt = site.observedAt?.let(UTC_SECONDS::format),
            )
        }
        return RiversBody(gages)
    }

    /**
     * Readings grouped per gauge, nearest first. A gauge qualifies only when it reports flow or
     * height — a temperature-only station says nothing about the river (mobile parseLatest).
     */
    internal fun parseLatest(element: JsonElement, lat: Double, lon: Double, now: Instant): List<Site> {
        data class Reading(val site: String, val code: String, val value: Double, val time: Instant, val distanceKm: Double)
        val readings = element.asObj()?.arr("features").orEmpty().mapNotNull { f ->
            val o = f.asObj() ?: return@mapNotNull null
            val p = o.obj("properties") ?: return@mapNotNull null
            val coords = o.obj("geometry")?.arr("coordinates")
                ?.mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.doubleOrNull }
                ?.takeIf { it.size >= 2 && it[1] in -90.0..90.0 && it[0] in -180.0..180.0 } ?: return@mapNotNull null
            val time = p.str("time")?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return@mapNotNull null
            val value = p.str("value")?.toDoubleOrNull() ?: return@mapNotNull null
            Reading(
                p.str("monitoring_location_id") ?: return@mapNotNull null,
                p.str("parameter_code") ?: return@mapNotNull null,
                // Most districts report in US customary; the unit field says which dialect this row is in.
                toMetric(p.str("unit_of_measure"), value),
                time,
                Units.distanceKm(lat, lon, coords[1], coords[0]),
            )
        }.filter { Duration.between(it.time, now) <= MAX_AGE }

        return readings.asSequence()
            .filter { it.code == DISCHARGE || it.code == GAGE_HEIGHT }
            .map { it.site }.distinct()
            .mapNotNull { siteId ->
                val mine = readings.filter { it.site == siteId }
                Site(
                    id = siteId,
                    distanceKm = mine.minOf { it.distanceKm },
                    // Latest reading wins per parameter: a gauge can report twice a day per code.
                    stageM = mine.filter { it.code == GAGE_HEIGHT }.maxByOrNull { it.time }?.value,
                    dischargeCms = mine.filter { it.code == DISCHARGE }.maxByOrNull { it.time }?.value,
                    waterTempC = mine.filter { it.code == WATER_TEMP }.maxByOrNull { it.time }?.value,
                    observedAt = mine.maxOf { it.time },
                )
            }
            .sortedBy { it.distanceKm }
            .toList()
    }

    /** Normalizes a USGS value to the metric shape the contract emits (m, m³/s, °C). */
    internal fun toMetric(unit: String?, value: Double): Double = when (unit) {
        "ft" -> Units.ftToM(value)
        "ft^3/s" -> Units.cfsToCms(value)
        "deg F" -> Units.fToC(value)
        else -> value // m, m^3/s, deg C and the no-unit case already are
    }

    /** Site names barely ever change: kept a day, like the geocoder (mobile caches them per run). */
    private suspend fun siteName(upstream: Upstream, cache: TtlCache, siteId: String): String {
        val safe = siteId.filter { it.isLetterOrDigit() || it == '-' }
        return cache.getOrLoad("usgs-site:$safe", CacheTtl.GEO_MS) {
            val page = upstream.getJson("$USGS_BASE/collections/monitoring-locations/items?f=json&id=$safe")
            val features = page.asObj()?.arr("features").orEmpty()
            (features.firstOrNull()?.asObj() ?: page.asObj())?.obj("properties")?.str("monitoring_location_name")
                ?: throw ApiError.upstream("USGS sent no name for this gauge.")
        }
    }

    /**
     * The 6-hour stage change for the continuous feed. The contract fixes
     * `properties=time,value`, which drops the unit field — USGS reports 00065 in feet
     * (the mobile client's gageHeightFt), so that's what converts here.
     */
    private suspend fun stageChange6h(upstream: Upstream, siteId: String): Double? = runCatching {
        val page = upstream.getJson(
            "$USGS_BASE/collections/continuous/items?f=json&monitoring_location_id=${siteId.filter { it.isLetterOrDigit() || it == '-' }}" +
                "&parameter_code=$GAGE_HEIGHT&time=PT6H&properties=time,value&skipGeometry=true&limit=100",
        )
        parseChange(page)?.let { round(Units.ftToM(it), 2) }
    }.getOrNull()

    /** The mobile parseChange: last minus first of a short (time, value) series, rising positive. */
    internal fun parseChange(element: JsonElement): Double? {
        val points = element.asObj()?.arr("features").orEmpty().mapNotNull { f ->
            val p = f.asObj()?.obj("properties") ?: return@mapNotNull null
            val time = p.str("time")?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() } ?: return@mapNotNull null
            val value = p.str("value")?.toDoubleOrNull() ?: return@mapNotNull null
            time to value
        }.sortedBy { it.first }
        if (points.size < 2) return null
        return points.last().second - points.first().second
    }

    private val UTC_SECONDS: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss'Z'").withZone(ZoneOffset.UTC)
}
