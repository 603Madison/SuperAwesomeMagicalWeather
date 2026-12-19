package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.LocalDate
import java.time.ZoneOffset

const val ACIS_BASE = "https://data.rcc-acis.org"

@Serializable
data class HistoryDay(val date: String, val maxTC: Double?, val minTC: Double?, val precipMm: Double?, val snowCm: Double?)

@Serializable
data class HistoryMeta(val name: String?, val lon: Double?, val lat: Double?)

@Serializable
data class HistoryBody(val meta: HistoryMeta, val days: List<HistoryDay>)

/**
 * NOAA RCC-ACIS gridded observations (mobile core/.../history/AcisClient.kt): a daily
 * analysis of thousands of station reports, keyless, over the contiguous US only.
 * ACIS's gridded element vocabulary has no snowfall column today (it answers
 * "elem_N: vX"; checked live), so the request asks for the contract's
 * maxt,mint,pcpn,snow and, when the snow column is the refused one, retries without it —
 * the grid's other values stay honest and snowCm is null until upstream grows the variable.
 */
object Acis {
    /** ACIS's missing-value sentinel (mobile AcisClient.MISSING): -999 is not a temperature. */
    private const val MISSING = -999.0

    suspend fun history(upstream: Upstream, lat: Double, lon: Double, days: Int): HistoryBody {
        val today = LocalDate.now(ZoneOffset.UTC)
        // Plain UTC dates: ACIS answers with each grid cell's own observation days anyway,
        // and a same-name place a few hours off in local time shifts only the day boundaries —
        // more than this "did it rain lately?" feed needs. No /points round-trip required.
        val sdate = today.minusDays(days.toLong()).toString()
        val edate = today.toString()
        val loc = "${Params.plainDecimal(lon, 4)},${Params.plainDecimal(lat, 4)}"
        var element = fetch(upstream, loc, sdate, edate, "maxt,mint,pcpn,snow")
        if (element.asObj()?.str("error")?.contains("elem_3") == true) {
            element = fetch(upstream, loc, sdate, edate, "maxt,mint,pcpn")
        }
        return parse(element)
    }

    private suspend fun fetch(upstream: Upstream, loc: String, sdate: String, edate: String, elems: String): JsonElement {
        val request = buildJsonObject {
            put("loc", loc)
            put("sdate", sdate)
            put("edate", edate)
            put("grid", "1")
            put("elems", elems)
            putJsonArray("meta") { add(JsonPrimitive("name")); add(JsonPrimitive("ll")) }
        }
        // Off-grid points (Paris): ACIS answers HTTP 200 with an empty body, which Upstream calls
        // an unreadable answer — the mobile client's HistoryUnavailableException maps to a miss, not a fault.
        return try {
            upstream.postJson("$ACIS_BASE/GridData", request.toString())
        } catch (e: ApiError) {
            if (e.code == "upstream") throw ApiError.noCoverage("Observed history isn't available for this place.") else throw e
        }
    }

    /** The contract's envelope: meta name/ll, rows of [date, maxt, mint, pcpn, snow?], all metric. */
    fun parse(element: JsonElement): HistoryBody {
        val root = element.asObj() ?: throw ApiError.upstream("The climate data service sent an unexpected answer.")
        if (root.str("error") != null) {
            throw ApiError.noCoverage("Observed history isn't available for this place.")
        }
        val days = root.arr("data").orEmpty().mapNotNull { row ->
            val cells = row as? JsonArray ?: return@mapNotNull null
            val date = runCatching { LocalDate.parse((cells.getOrNull(0) as? JsonPrimitive)?.content) }.getOrNull()
                ?: return@mapNotNull null
            // ACIS quotes values as strings and writes T (trace) and M (missing) there; non-numbers drop out.
            fun value(i: Int): Double? = (cells.getOrNull(i) as? JsonPrimitive)?.content?.toDoubleOrNull()?.takeIf { it > MISSING }
            val maxT = value(1)?.let(Units::fToC)
            val minT = value(2)?.let(Units::fToC)
            val precip = value(3)?.let(Units::inchesToMm)
            // Same ×2.54, but snow depth in cm is exactly how the contract asks for it.
            val snow = value(4)?.let { round(it * 2.54, 1) }
            if (maxT == null && minT == null && precip == null && snow == null) return@mapNotNull null
            HistoryDay(
                date = date.toString(),
                maxTC = round(maxT, 1),
                minTC = round(minT, 1),
                precipMm = round(precip, 2),
                snowCm = snow,
            )
        }
        // An all -999 stretch means the analysis hasn't caught up (or the cell is water, mobile parity).
        if (days.isEmpty()) throw ApiError.noCoverage("Observed history isn't available for this place.")
        val meta = root.obj("meta")
        // ACIS's ll is [lon, lat] (mobile parseSnowDepth reads it the same way).
        val ll = meta?.arr("ll")?.mapNotNull { (it as? JsonPrimitive)?.doubleOrNull }?.takeIf { it.size >= 2 }
        return HistoryBody(
            meta = HistoryMeta(
                name = meta?.str("name"),
                lon = round(ll?.getOrNull(0) ?: meta?.dbl("lon"), 4),
                lat = round(ll?.getOrNull(1) ?: meta?.dbl("lat"), 4),
            ),
            // Oldest first, as ACIS sends it; the in-progress day is included (docs/server-api.md).
            days = days,
        )
    }
}
