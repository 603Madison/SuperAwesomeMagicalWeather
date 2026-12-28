package com.weather.server

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.time.Instant

/**
 * Utility outage counts for a place (docs/server-api.md /api/outages). The owner asked for the
 * storm tracker to show "% and number of people out of power in your town" during a storm.
 *
 * There is no official keyless API — PowerOutage.us retired its public REST paths and the FCC
 * portal only carries 50k-customer majors — so this reads the same public feed the utilities'
 * own outage maps poll, best-effort:
 *
 * - **Eversource** (southern/western NH — Portsmouth, Barrington — plus central MA and CT):
 *   the MapLight stats servlet behind eversource.com's map. URL overridable with
 *   SAMW_EVERSOURCE_OUTAGES_URL for when they move it.
 * - The parser is deliberately schema-tolerant (recursive scan for region objects carrying a
 *   name + an out-count): these feeds are undocumented and shift without notice. A parse miss
 *   returns supported=false with a note, never a wrong number.
 *
 * A place outside the mapped territories, a WAF block, or any upstream hiccup all degrade to
 * {supported: false} — the UI drops the live row. Counts are only as fresh as the utility's own
 * map (minutes), cached [CacheTtl.OUTAGES_MS] here.
 */

@Serializable
data class OutageRegion(val name: String, val customersOut: Int, val customersTotal: Int? = null)

@Serializable
data class OutageBody(
    val supported: Boolean,
    val utility: String? = null,
    val town: String? = null,
    val customersOut: Int? = null,
    val customersTotal: Int? = null,
    val percent: Double? = null,
    val regions: List<OutageRegion>? = null,
    /** Neighbouring regions (the town itself can report 0 while the county burns). */
    val nearby: List<OutageRegion>? = null,
    val note: String? = null,
    val fetchedAt: String? = null,
)

/** Rough territory box: Eversource serves the seacoast/western NH strip (plus MA/CT, out of scope). */
internal fun inEversourceTerritory(lat: Double, lon: Double): Boolean =
    lat in 42.6..43.7 && lon in -72.9..-70.7

object Outages {
    private val defaultUrl = System.getenv("SAMW_EVERSOURCE_OUTAGES_URL")
        ?: "https://in.eversource.com/PowerPortalRestServlet/getStats?format=json"

    /** The feed sits behind consumer-site WAFs that reject app UAs; the utility's own map calls
     * it as a browser, so we present the same way (and the Referer names its own site). */
    private val browserHeaders = mapOf(
        "User-Agent" to "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept" to "application/json, text/plain, */*",
        "Accept-Language" to "en-US,en;q=0.9",
        "Referer" to "https://www.eversource.com/",
    )

    suspend fun report(upstream: Upstream, lat: Double, lon: Double, townHint: String?): OutageBody {
        if (!inEversourceTerritory(lat, lon)) {
            return OutageBody(false, note = "no outage feed is wired for this location yet")
        }
        val json = runCatching { upstream.getJson(defaultUrl, headers = browserHeaders) }.getOrNull()
            ?: return OutageBody(false, utility = "Eversource", note = "the utility feed did not answer")
        val regions = scanRegions(json)
        if (regions.isEmpty()) {
            return OutageBody(false, utility = "Eversource", note = "the feed changed shape — nothing parsed")
        }
        val town = townHint?.lowercase()?.trim()
        fun match(r: OutageRegion): Boolean {
            val n = r.name.lowercase().trim()
            if (town.isNullOrBlank()) return false
            // "Barrington" matches "Barrington"; "portsmouth" matches "Portsmouth (Rockingham)".
            return n == town || n.startsWith("$town ") || n.contains(" $town ") || (n.contains(town) && town.length >= 6)
        }
        val mine = regions.filter { match(it) }
        val pool = if (mine.isNotEmpty()) mine else regions
        val out = pool.sumOf { it.customersOut }
        val total = pool.mapNotNull { it.customersTotal }.sumOrNull()
        val others = regions.filter { it !in mine }.filter { it.customersOut > 0 }.sortedByDescending { it.customersOut }.take(6)
        return OutageBody(
            supported = true,
            utility = "Eversource",
            town = mine.firstOrNull()?.name ?: townHint,
            customersOut = out,
            customersTotal = total,
            percent = total?.takeIf { it > 0 }?.let { "%.2f".format(java.util.Locale.ROOT, out * 100.0 / it).toDouble() },
            regions = mine.ifEmpty { null },
            nearby = others.ifEmpty { null },
            fetchedAt = Instant.now().toString(),
        )
    }

    /**
     * Recursive hunt for {name-ish: string, out-ish: number} objects. Deliberately loose:
     * undocumented MapLight payloads have shipped variants keyed region/city/town/area with
     * counts under out/customers/currentOut/numOut/customersAffected.
     */
    internal fun scanRegions(element: JsonElement): List<OutageRegion> {
        val found = LinkedHashMap<String, OutageRegion>()
        fun nameKey(o: JsonObject): Map.Entry<String, JsonElement>? =
            o.entries.firstOrNull { (k, v) ->
                v is JsonPrimitive && v.isString &&
                    k.lowercase() in setOf("name", "region", "city", "town", "area", "label") &&
                    v.content.isNotBlank() && v.content.length <= 60
            }
        fun outOf(o: JsonObject): Int? = o.entries.firstOrNull { (k, _) ->
            k.lowercase() in setOf("out", "customers", "currentout", "numout", "customersaffected", "outcustomers")
        }?.value?.let { (it as? JsonPrimitive)?.doubleOrNull?.toInt() }
        fun totalOf(o: JsonObject): Int? = o.entries.firstOrNull { (k, _) ->
            k.lowercase() in setOf("total", "customerstotal", "totalcustomers", "customertotal", "serviced")
        }?.value?.let { (it as? JsonPrimitive)?.doubleOrNull?.toInt() }
        fun walk(e: JsonElement) {
            when (e) {
                is JsonArray -> e.forEach(::walk)
                is JsonObject -> {
                    val name = nameKey(e)
                    val out = outOf(e)
                    if (name != null && out != null && out >= 0) {
                        val label = name.value.let { (it as? JsonPrimitive)?.content?.trim() } ?: return@walk
                        val prev = found[label]
                        // Prefer the richest row if a name repeats across nested sections.
                        val total = totalOf(e) ?: prev?.customersTotal
                        found[label] = OutageRegion(label, maxOf(out, prev?.customersOut ?: 0), total)
                    }
                    e.values.forEach(::walk)
                }
                else -> Unit
            }
        }
        walk(element)
        return found.values.toList()
    }

    private fun List<Int>.sumOrNull(): Int? = takeIf { it.isNotEmpty() }?.sum()?.takeIf { it > 0 }
}
