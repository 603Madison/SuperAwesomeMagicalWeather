package com.weather.server.routes

import com.weather.server.ApiError
import com.weather.server.CacheTtl
import com.weather.server.FieldBody
import com.weather.server.FieldSpec
import com.weather.server.Fields
import com.weather.server.OpenMeteo
import com.weather.server.Services
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * GET /api/field — coarse scalar fields for the radar's windy-style overlays (wind, gusts,
 * temperature, humidity, pressure, clouds), sampled from Open-Meteo's multi-point API over the
 * requested bounding box. Row-major from the northern edge; nulls mark points the model lacks.
 */
fun Route.fieldRoutes(services: Services) {
    get("/api/field") {
        val query = call.request.queryParameters
        val spec = Fields.SPECS[query["var"].orEmpty()]
            ?: throw ApiError.badRequest("Unknown layer: expected one of ${Fields.SPECS.keys.joinToString()}.")
        val bbox = query["bbox"]?.split(',')?.mapNotNull { it.trim().toDoubleOrNull() }
        if (bbox == null || bbox.size != 4) throw ApiError.badRequest("bbox must be minLon,minLat,maxLon,maxLat.")
        val (minLon, minLat, maxLon, maxLat) = bbox
        if (minLon >= maxLon || minLat >= maxLat || maxLon - minLon > 60.0) {
            throw ApiError.badRequest("The layer area must be a sane box up to 60° wide.")
        }
        val hoursAhead = (query["hoursAhead"]?.toIntOrNull() ?: 0).coerceIn(0, 120)
        val res = (query["res"]?.toIntOrNull() ?: 18).coerceIn(8, 24)
        val grid = lattice(minLon, minLat, maxLon, maxLat, res)
        // Cache the whole shape under a rounded box so adjacent pans mostly skip upstream calls.
        val key = fieldKey(spec.key, minLon, minLat, maxLon, maxLat, hoursAhead, grid)
        call.respond(services.cache.getOrLoad(key, CacheTtl.FIELD_MS) {
            val lats = ArrayList<Double>(grid.nx * grid.ny)
            val lons = ArrayList<Double>(grid.nx * grid.ny)
            for (row in 0 until grid.ny) {
                val lat = maxLat - (row + 0.5) * (maxLat - minLat) / grid.ny
                for (col in 0 until grid.nx) lons.add(minLon + (col + 0.5) * (maxLon - minLon) / grid.nx)
                repeat(grid.nx) { lats.add(lat) }
            }
            val fetch = OpenMeteo.field(services.upstream, spec, lats, lons, hoursAhead)
            if (fetch.values.none { it != null }) throw ApiError.upstream("The weather model sent no data for this area.")
            val present = fetch.values.filterNotNull()
            FieldBody(
                variable = spec.key,
                units = spec.units,
                nx = grid.nx,
                ny = grid.ny,
                bbox = listOf(minLon, minLat, maxLon, maxLat),
                hoursAhead = hoursAhead,
                values = fetch.values.map { it?.let { v -> v.round1() } },
                directions = fetch.directions?.map { it?.let { v -> v.round1() } },
                min = present.min().round1(),
                max = present.max().round1(),
                source = "open-meteo",
            )
        })
    }
}

/**
 * Grid shape for the box: [res] columns, rows sized so cells stay near-square on screen
 * (a degree of longitude shrinks with cos(latitude) around the box's middle).
 */
internal fun lattice(minLon: Double, minLat: Double, maxLon: Double, maxLat: Double, res: Int): GridShape {
    val midLat = ((minLat + maxLat) / 2.0).coerceIn(-89.0, 89.0)
    val cellDegLat = max((maxLon - minLon) / res * cos(Math.toRadians(midLat)), 0.01)
    val ny = ((maxLat - minLat) / cellDegLat).roundToInt().coerceIn(4, 24)
    // Open-Meteo caps a multi-point request at ~1000 coordinates; stay well under.
    val nx = min(res, max(400 / ny, 4))
    return GridShape(nx, ny)
}

internal data class GridShape(val nx: Int, val ny: Int)

/** Cache key: the box quantized to a quarter degree, plus the exact grid shape and hour read. */
internal fun fieldKey(variable: String, minLon: Double, minLat: Double, maxLon: Double, maxLat: Double, hoursAhead: Int, shape: GridShape): String =
    "field:$variable:${(minLon * 4).roundToInt() / 4.0}:${(minLat * 4).roundToInt() / 4.0}:" +
        "${(maxLon * 4).roundToInt() / 4.0}:${(maxLat * 4).roundToInt() / 4.0}:$hoursAhead:${shape.nx}x${shape.ny}"

private fun Double.round1(): Double = (this * 10).roundToInt() / 10.0
