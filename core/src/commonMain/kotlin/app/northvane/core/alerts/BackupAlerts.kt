package app.northvane.core.alerts

import app.northvane.core.json.NorthvaneJson
import app.northvane.core.json.arr
import app.northvane.core.json.asObj
import app.northvane.core.json.int
import app.northvane.core.json.obj
import app.northvane.core.json.str
import app.northvane.core.model.AlertCategory
import app.northvane.core.model.AlertSeverity
import app.northvane.core.model.GeoPoint
import app.northvane.core.model.WeatherAlert
import app.northvane.core.net.HttpEngine
import app.northvane.core.net.HttpStatusException
import app.northvane.core.net.ParseException
import app.northvane.core.net.Request
import app.northvane.core.net.fetch
import app.northvane.core.time.*

/**
 * The National Weather Service's warnings, watches and advisories from the
 * Iowa Environmental Mesonet, which keeps its own copy of every NWS alert
 * (VTEC events). Only used when weather.gov's alert service isn't answering,
 * which tends to happen during big storms, exactly when alerts matter. It
 * gives each event's name and times, not the full text, and doesn't carry
 * products outside VTEC (special weather statements, outlooks).
 */
class BackupAlerts(private val http: HttpEngine, private val base: String = BASE) {

    suspend fun alerts(point: GeoPoint, now: Instant): List<WeatherAlert> {
        val today = now.atZone(ZoneOffset.UTC).toLocalDate()
        val url = "$base/json/vtec_events_bypoint.php?lat=${GeoPoint.format(point.latitude)}&lon=${GeoPoint.format(point.longitude)}" +
            "&sdate=${today.minusDays(3)}&edate=${today.plusDays(2)}"
        val response = http.fetch(Request.Builder().url(url).build(), maxBytes = 512L * 1024)
        if (response.code !in 200..299) throw HttpStatusException(response.code, "Iowa Environmental Mesonet")
        return parse(response.body, now, base)
    }

    companion object {
        const val BASE = "https://mesonet.agron.iastate.edu"
        const val SOURCE_NAME = "Iowa Environmental Mesonet"

        /**
         * The events in effect or still to come at [now]. A cancelled or
         * upgraded event comes back with its expiry moved into the past, and
         * one event is listed once per zone: both are dropped here.
         */
        fun parse(json: String, now: Instant, base: String = BASE): List<WeatherAlert> {
            val root = runCatching { NorthvaneJson.parseToJsonElement(json).asObj() }.getOrNull()
                ?: throw ParseException("Unexpected response from the $SOURCE_NAME")
            val seen = mutableSetOf<String>()
            return root.arr("events").orEmpty().mapNotNull { e ->
                val o = e.asObj() ?: return@mapNotNull null
                val name = o.str("name")?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                val expire = o.str("expire")?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return@mapNotNull null
                if (expire <= now) return@mapNotNull null
                val issue = o.str("issue")?.let { runCatching { Instant.parse(it) }.getOrNull() }
                val phenomena = o.str("phenomena")?.takeIf { it.matches(Regex("[A-Z]{2}")) } ?: return@mapNotNull null
                val significance = o.str("significance")?.takeIf { it.matches(Regex("[A-Z]")) } ?: return@mapNotNull null
                val eventId = o.int("eventid") ?: return@mapNotNull null
                val path = o.str("url")?.takeIf { it.startsWith("/vtec/") && it.none { c -> c.isWhitespace() || c == '"' || c == '<' } }
                // The four-letter office (KGYX, PAFC, TJSJ) is in the link; the plain "wfo" field drops its first letter.
                val office = path?.let { Regex("""wfo=([A-Z]{4})""").find(it)?.groupValues?.get(1) }
                    ?: o.str("wfo")?.takeIf { it.matches(Regex("[A-Z]{3}")) }?.let { "K$it" }
                    ?: return@mapNotNull null
                val vtec = "$office.$phenomena.$significance.${eventId.toString().padStart(4, '0')}"
                if (!seen.add(vtec)) return@mapNotNull null
                WeatherAlert(
                    id = "vtec:$vtec",
                    threadId = "vtec:$vtec",
                    event = name,
                    headline = null,
                    description = "weather.gov's alert service isn't answering, so this comes from the $SOURCE_NAME's copy of the " +
                        "National Weather Service alert. It doesn't include the full text" +
                        (path?.let { ", which is at $base$it" } ?: "") + ".",
                    instruction = null,
                    severity = when (significance) {
                        "W" -> AlertSeverity.SEVERE
                        "A" -> AlertSeverity.MODERATE
                        else -> AlertSeverity.MINOR
                    },
                    urgency = null,
                    certainty = null,
                    category = when (significance) {
                        "W" -> AlertCategory.WARNING
                        "A" -> AlertCategory.WATCH
                        "Y" -> AlertCategory.ADVISORY
                        "S" -> AlertCategory.STATEMENT
                        else -> AlertClassifier.categorize(name)
                    },
                    effective = issue,
                    onset = issue,
                    expires = expire,
                    ends = expire,
                    senderName = "NWS ${office.drop(1)}",
                    vtec = vtec,
                    viaBackup = true,
                )
            }
        }
    }
}
