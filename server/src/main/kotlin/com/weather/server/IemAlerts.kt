package com.weather.server

import kotlinx.serialization.json.JsonElement
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale

const val IEM_BASE = "https://mesonet.agron.iastate.edu"

/**
 * The backup alert source (docs/server-api.md /api/alerts, `source: "iem"`): the Iowa
 * Environmental Mesonet's copy of NWS VTEC events by point. Used only when weather.gov itself
 * fails (5xx, timeout, network trouble) — it has no CAP text, so each alert carries its name,
 * office, times and a link to IEM's full-text page instead.
 */
object IemAlerts {
    /** The by-point query: events issued from three days back through two days ahead (UTC dates). */
    fun url(lat: Double, lon: Double, now: Instant): String {
        val today = LocalDate.ofInstant(now, ZoneOffset.UTC)
        return "$IEM_BASE/json/vtec_events_bypoint.php?lat=${"%.4f".format(Locale.ROOT, lat)}" +
            "&lon=${"%.4f".format(Locale.ROOT, lon)}&sdate=${today.minusDays(3)}&edate=${today.plusDays(2)}"
    }

    suspend fun alerts(upstream: Upstream, lat: Double, lon: Double, now: Instant = Instant.now()): List<AlertOut> =
        parse(upstream.getJson(url(lat, lon, now)), now)

    /**
     * Still-running events only (a cancelled or upgraded event comes back with `expire` in the
     * past), one per VTEC event — the feed lists an event once per UGC zone, so the zones are
     * gathered into its areaDesc.
     */
    fun parse(element: JsonElement, now: Instant): List<AlertOut> {
        val events = element.asObj()?.arr("events") ?: throw ApiError.upstream("The backup alert feed sent an unexpected answer.")
        data class Acc(val o: kotlinx.serialization.json.JsonObject, val zones: MutableList<String>)
        val byEvent = LinkedHashMap<String, Acc>()
        for (e in events) {
            val o = e.asObj() ?: continue
            val expire = o.str("expire")?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: continue
            if (!expire.isAfter(now)) continue
            val wfo = o.str("wfo")?.uppercase(Locale.ROOT)?.takeIf { WFO.matches(it) } ?: continue
            val ph = o.str("phenomena")?.uppercase(Locale.ROOT)?.takeIf { CODE.matches(it) } ?: continue
            val sig = o.str("significance")?.uppercase(Locale.ROOT)?.takeIf { SIG.matches(it) } ?: continue
            val eventId = o.long("eventid") ?: o.str("eventid")?.toLongOrNull() ?: continue
            val key = vtecKey(wfo, ph, sig, eventId)
            val acc = byEvent.getOrPut(key) { Acc(o, mutableListOf()) }
            o.str("ugc")?.takeIf { it.isNotBlank() && it !in acc.zones }?.let { acc.zones += it }
        }
        return byEvent.map { (key, acc) -> toAlert(key, acc.o, acc.zones) }.sortedWith(NwsApi.alertDisplayOrder)
    }

    private fun toAlert(key: String, o: kotlinx.serialization.json.JsonObject, zones: List<String>): AlertOut {
        val wfo = o.str("wfo")!!.uppercase(Locale.ROOT)
        val sigWord = when (o.str("significance")?.uppercase(Locale.ROOT)) {
            "W" -> "Warning"
            "A" -> "Watch"
            "Y" -> "Advisory"
            "S" -> "Statement"
            else -> null
        }
        val event = o.str("name")?.trim()?.takeIf { it.isNotEmpty() }
            ?: listOfNotNull(o.str("ph_name")?.trim(), sigWord ?: o.str("sig_name")?.trim()).joinToString(" ").ifBlank { "Weather alert" }
        val link = fullTextLink(o.str("url"))
        val issue = o.str("issue")
        val expire = o.str("expire")
        return AlertOut(
            id = "iem:$key",
            event = event,
            headline = "$event issued by NWS $wfo",
            description = buildString {
                append("weather.gov isn't answering right now, so this alert comes from the Iowa Environmental Mesonet's copy of the National Weather Service's alerts. ")
                append("Only the alert's name and times are available here")
                if (link != null) append("; the full text is at $link") else append('.')
            },
            instruction = null,
            severity = null,
            urgency = null,
            certainty = null,
            sent = issue,
            effective = issue,
            onset = issue,
            expires = expire,
            ends = expire,
            areaDesc = zones.joinToString(", ").ifEmpty { null },
            senderName = "NWS $wfo",
            geometry = null,
            eventKey = key,
        )
    }

    /** IEM's full-text page for a relative `/vtec/...` path; anything else (absolute, odd characters) is dropped. */
    internal fun fullTextLink(path: String?): String? {
        if (path == null || !path.startsWith("/vtec/") || !SAFE_PATH.matches(path) || ".." in path || "//" in path) return null
        val uri = runCatching { java.net.URI(IEM_BASE + path) }.getOrNull() ?: return null
        if (uri.scheme != "https" || uri.host != "mesonet.agron.iastate.edu" || uri.port != -1 || uri.userInfo != null) return null
        return uri.toString()
    }

    /** The VTEC identity both sources share: office (last three letters), phenomenon, significance, number. */
    fun vtecKey(office: String, phenomena: String, significance: String, eventId: Long): String =
        "${office.uppercase(Locale.ROOT).takeLast(3)}.${phenomena.uppercase(Locale.ROOT)}.${significance.uppercase(Locale.ROOT)}.$eventId"

    private val WFO = Regex("^[A-Z]{3,4}$")
    private val CODE = Regex("^[A-Z]{2}$")
    private val SIG = Regex("^[A-Z]$")
    private val SAFE_PATH = Regex("^/vtec/[A-Za-z0-9/?=&._#-]*$")
}
