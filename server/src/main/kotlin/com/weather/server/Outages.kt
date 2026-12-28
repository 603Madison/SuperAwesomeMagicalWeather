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
 *   name + an out-count): these feeds are undocumented and shift without notice. A parse miss,
 *   or a town the feed doesn't list, returns supported=false with a note, never a wrong number.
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

    /** The whole feed's regions, or null when it didn't answer or parsed to nothing. */
    suspend fun fetchRegions(upstream: Upstream): FeedResult =
        runCatching { upstream.getJson(defaultUrl, headers = browserHeaders) }.getOrNull()
            ?.let { FeedResult(true, scanTree(it)) }
            ?: FeedResult(false, emptyList())

    /** One feed read: [answered] false when the utility didn't answer at all. */
    class FeedResult(val answered: Boolean, val regions: List<ScannedRegion>)

    suspend fun report(upstream: Upstream, lat: Double, lon: Double, townHint: String?): OutageBody {
        if (!inEversourceTerritory(lat, lon)) return outsideTerritory()
        return reportFrom(fetchRegions(upstream), townHint)
    }

    internal fun outsideTerritory() = OutageBody(false, note = "no outage feed is wired for this location yet")

    /**
     * The per-town answer from one feed read. When the town matches nothing the answer is
     * unsupported ("town not found"), never the whole utility's total under the user's town name.
     * When a region and one of its own sub-regions both match, only the most specific counts, so
     * a county and the town inside it aren't added together.
     */
    fun reportFrom(feed: FeedResult, townHint: String?): OutageBody {
        if (!feed.answered) return OutageBody(false, utility = "Eversource", note = "the utility feed did not answer")
        val scanned = feed.regions
        if (scanned.isEmpty()) return OutageBody(false, utility = "Eversource", note = "the feed changed shape — nothing parsed")
        val town = normalizeTown(townHint)
        val matched = if (town == null) emptyList() else {
            val exact = scanned.filter { it.region.name.lowercase().trim() == town }
            exact.ifEmpty { scanned.filter { looseMatch(it.region.name, town) } }
        }
        // Drop any match that is an ancestor of another match: the child is the town itself.
        val mine = matched.filter { m -> matched.none { other -> other !== m && m.region.name in other.ancestors } }
        val ancestorsOfMine = mine.flatMap { it.ancestors }.toSet()
        val others = scanned
            .filter { it !in mine && it.region.name !in ancestorsOfMine && it.region.customersOut > 0 }
            .filter { s -> scanned.none { it.ancestors.contains(s.region.name) } } // leaves only: no parent totals
            .map { it.region }
            .sortedByDescending { it.customersOut }
            .take(6)
        if (mine.isEmpty()) {
            return OutageBody(
                supported = false,
                utility = "Eversource",
                town = townHint?.trim()?.take(80)?.ifBlank { null },
                nearby = others.ifEmpty { null },
                note = if (town == null) "no town to look up" else "this town isn't listed in the utility feed",
                fetchedAt = Instant.now().toString(),
            )
        }
        val regions = mine.map { it.region }
        val out = regions.sumOf { it.customersOut }
        val total = regions.mapNotNull { it.customersTotal }.sumOrNull()
        return OutageBody(
            supported = true,
            utility = "Eversource",
            town = regions.first().name,
            customersOut = out,
            customersTotal = total,
            percent = total?.takeIf { it > 0 }?.let { "%.2f".format(java.util.Locale.ROOT, out * 100.0 / it).toDouble() },
            regions = regions,
            nearby = others.ifEmpty { null },
            fetchedAt = Instant.now().toString(),
        )
    }

    /** "Barrington" matches "Barrington"; "portsmouth" matches "Portsmouth (Rockingham)". */
    private fun looseMatch(name: String, town: String): Boolean {
        val n = name.lowercase().trim()
        return n.startsWith("$town ") || n.contains(" $town ") || (n.contains(town) && town.length >= 6)
    }

    /** A town hint reduced to letters, digits, spaces, hyphens and apostrophes; null when nothing's left. */
    internal fun normalizeTown(raw: String?): String? =
        raw?.lowercase()?.replace(Regex("[^a-z0-9 '.-]"), " ")?.replace(Regex("\\s+"), " ")?.trim()?.take(60)?.ifBlank { null }

    /** A region found in the feed, with the names of the regions it sits inside (outermost first). */
    class ScannedRegion(val region: OutageRegion, val ancestors: List<String>)

    /** The flat list the tests (and older callers) read. */
    internal fun scanRegions(element: JsonElement): List<OutageRegion> = scanTree(element).map { it.region }

    /**
     * Recursive hunt for {name-ish: string, out-ish: number} objects. Deliberately loose:
     * undocumented MapLight payloads have shipped variants keyed region/city/town/area with
     * counts under out/customers/currentOut/numOut/customersAffected. Each region remembers the
     * regions it was nested in, so parent totals are never added to their children's.
     */
    internal fun scanTree(element: JsonElement): List<ScannedRegion> {
        val found = LinkedHashMap<String, ScannedRegion>()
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
        fun walk(e: JsonElement, ancestors: List<String>) {
            when (e) {
                is JsonArray -> e.forEach { walk(it, ancestors) }
                is JsonObject -> {
                    val name = nameKey(e)
                    val out = outOf(e)
                    var inner = ancestors
                    if (name != null && out != null && out >= 0) {
                        val label = (name.value as? JsonPrimitive)?.content?.trim()
                        if (label != null && label !in ancestors) {
                            val prev = found[label]
                            // A name repeated across sections is one region: keep the richest row.
                            val total = totalOf(e) ?: prev?.region?.customersTotal
                            found[label] = ScannedRegion(
                                OutageRegion(label, maxOf(out, prev?.region?.customersOut ?: 0), total),
                                prev?.ancestors ?: ancestors,
                            )
                            inner = ancestors + label
                        }
                    }
                    e.values.forEach { walk(it, inner) }
                }
                else -> Unit
            }
        }
        walk(element, emptyList())
        return found.values.toList()
    }

    private fun List<Int>.sumOrNull(): Int? = takeIf { it.isNotEmpty() }?.sum()?.takeIf { it > 0 }
}
