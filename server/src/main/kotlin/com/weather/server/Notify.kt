package com.weather.server

import com.weather.server.routes.cachedAlerts
import com.weather.server.routes.cachedNowcast
import com.weather.server.routes.resolvePlace
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.slf4j.LoggerFactory

/**
 * The notification scheduler (docs/server-api.md "Notifications"): one daemon coroutine, one tick
 * every five minutes. For each distinct rounded place it reuses the routes' own cached loads —
 * never raw HTTP loops, never an upstream call the API wouldn't already make — then per
 * subscription plans the events its prefs allow, queues them, and pokes the push endpoint with an
 * empty-body VAPID POST (the service worker does the fetching). Dead endpoints (404/410) drop the
 * subscription at once; other failures get two more ticks before they do. A tick that throws never
 * kills the loop.
 */
class PushScheduler(private val services: Services) {
    fun start(scope: CoroutineScope) {
        scope.launch {
            log.info("Push scheduler armed: one tick every {} s while subscriptions exist", TICK_MS / 1000)
            while (isActive) {
                delay(TICK_MS)
                try {
                    tick(Instant.now())
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log.warn("Notification tick failed; trying again next minute-mark", e)
                }
            }
        }
    }

    internal suspend fun tick(now: Instant) {
        val subs = services.subscriptions.snapshot()
        if (subs.isEmpty()) return // no visitors: nothing is fetched, nothing is written
        val vapid = services.vapid // first real use generates the identity file
        val groups = subs.groupBy { Params.key(it.place.lat, it.place.lon) }.entries.sortedBy { it.key }
        // At most MAX_PLACES_PER_TICK places are checked a tick; past that the window rotates so
        // every place still gets its turn (a flood of subscriptions can't multiply upstream calls).
        val start = if (groups.size > MAX_PLACES_PER_TICK) ((tickCount * MAX_PLACES_PER_TICK) % groups.size).toInt() else 0
        tickCount++
        val window = (0 until minOf(groups.size, MAX_PLACES_PER_TICK)).map { groups[(start + it) % groups.size] }
        for ((key, group) in window) {
            val first = group.first()
            val zone = placeZone(services, first.place.lat, first.place.lon)
            // Shared with /api/alerts and /api/nowcast: the tick only ever reads the same caches.
            // A failed check is null — "unknown", never "no alerts": nothing is planned from it.
            val alerts = silent { cachedAlerts(services, key) }
            val nowcast = if (group.any { it.prefs.rainSoon }) silent { cachedNowcast(services, first.place.lat, first.place.lon, key) } else null
            for (sub in group) {
                if (!services.pushEndpointAllowed(sub.endpoint)) {
                    // Stored before the push-service allowlist existed: never POSTed to again.
                    services.subscriptions.removeByToken(sub.token)
                    continue
                }
                val (events, dedupKeys) = planEvents(sub, alerts, nowcast, zone, now)
                if (events.isNotEmpty() || dedupKeys.isNotEmpty()) {
                    services.subscriptions.appendEvents(sub.token, events, dedupKeys)
                }
                val retryPending = sub.retryCount in 1..MAX_PUSH_RETRIES && sub.queue.any { !it.read }
                if (events.isNotEmpty() || retryPending) {
                    poke(vapid, sub)
                }
            }
        }
    }

    private var tickCount = 0L

    private suspend fun poke(vapid: VapidKeys, sub: Subscription) {
        pokeSubscription(services, vapid, sub)
    }

    private companion object {
        const val TICK_MS = 5L * 60 * 1000
        const val MAX_PLACES_PER_TICK = 100

        val log = LoggerFactory.getLogger("samw.notify")
    }
}

/** How a poke went: the push service took it, the subscription is gone, or it failed (retry later). */
internal enum class PokeResult { SENT, GONE, FAILED }

/** Failed pokes retry at most this many more ticks, then the subscription drops. */
internal const val MAX_PUSH_RETRIES = 2

/** One empty-body VAPID poke; the reply decides the subscription's fate (contract rules). */
internal suspend fun pokeSubscription(services: Services, vapid: VapidKeys, sub: Subscription): PokeResult {
    val jwt = try {
        vapid.jwtFor(sub.endpoint, subject = services.config.vapidSubject)
    } catch (e: Exception) {
        notifyLog.warn("Could not sign a VAPID assertion for a subscription; leaving it queued")
        return PokeResult.FAILED
    }
    val status = try {
        services.upstream.postForStatus(
            sub.endpoint,
            "",
            mapOf("Authorization" to "vapid t=$jwt,k=${vapid.publicKeyB64}"),
        )
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null // transport failure: same bookkeeping as an error status
    }
    return when {
        status != null && status in 200..299 -> {
            services.subscriptions.setRetry(sub.token, 0)
            PokeResult.SENT
        }
        status == 404 || status == 410 -> {
            services.subscriptions.removeByToken(sub.token)
            PokeResult.GONE
        }
        else -> {
            val retries = sub.retryCount + 1
            if (retries > MAX_PUSH_RETRIES) services.subscriptions.removeByToken(sub.token)
            else services.subscriptions.setRetry(sub.token, retries)
            PokeResult.FAILED
        }
    }
}

private val notifyLog = LoggerFactory.getLogger("samw.notify")

/**
 * The page a notification opens: the subscription's place on the Today view,
 * `/today?lat=…&lon=…&name=…` (4 decimals, the name percent-encoded; no name, no param) — the
 * exact form web/public/sw.js builds when it has to fall back on its own.
 */
internal fun placeLink(place: PushPlace): String {
    val name = place.name?.takeIf { it.isNotBlank() }
        ?.let { "&name=" + java.net.URLEncoder.encode(it, Charsets.UTF_8).replace("+", "%20") }
        .orEmpty()
    return "/today?lat=${"%.4f".format(Locale.ROOT, place.lat)}&lon=${"%.4f".format(Locale.ROOT, place.lon)}$name"
}

/**
 * Event name → category slug. Kept in sync on purpose with the mobile core's
 * alerts/AlertClassifier.kt (models/Models.kt's AlertCategory) and web/src/lib/api.ts's
 * alertCategory — the SPA colors its banners by the same classes; change one, change all three.
 */
internal fun alertCategory(event: String): String {
    val e = event.trim().lowercase(Locale.ROOT)
    return when {
        e.endsWith("warning") || e.endsWith("emergency") || e == "evacuation immediate" ||
            e == "civil danger warning" -> "warning"
        e.endsWith("watch") -> "watch"
        e.endsWith("advisory") -> "advisory"
        e.endsWith("statement") || e.endsWith("outlook") || e.endsWith("message") ||
            e.endsWith("forecast") -> "statement"
        else -> "other"
    }
}

private fun PushPrefs.allows(category: String): Boolean = when (category) {
    "warning" -> warning
    "watch" -> watch
    "advisory" -> advisory
    "statement" -> statement
    else -> false // "other" alerts notify nobody: the contract's prefs have no bucket for them
}

/**
 * What one subscription should be told about right now: fresh alert events by category, a rain
 * heads-up when the next 30 minutes of the nowcast carry ≥0.1 mm (once per local hour block), and
 * the tonight trigger in the first tick at or after 19:15 place-local (once a day, until 23:00). Already-seen dedup keys drop
 * repeats; the returned keys are what the store must remember. Pure, so the tests cover it all.
 */
internal fun planEvents(
    sub: Subscription,
    alerts: AlertsBody?,
    nowcast: NowcastBody?,
    zone: ZoneId,
    now: Instant,
): Pair<List<QueuedEvent>, List<String>> {
    val events = mutableListOf<QueuedEvent>()
    val keys = mutableListOf<String>()
    val seen = sub.dedup.toHashSet()
    // The service worker composes rain/tonight wording from this link's place (web/public/sw.js).
    val link = placeLink(sub.place)
    fun add(key: String, event: QueuedEvent) {
        if (key in seen) return
        seen += key
        keys += key
        events += event
    }
    alerts?.alerts?.forEach { alert ->
        if (!sub.prefs.allows(alertCategory(alert.event))) return@forEach
        // The VTEC identity is shared by weather.gov and the IEM backup, so a source flip mid-storm
        // doesn't repeat the alert (nor do weather.gov's routine updates of one event); the id key
        // stays for alerts without VTEC and for stores written before this.
        val idKey = "alert|${alert.id}"
        val vtecKey = alert.eventKey?.let { "vtec|$it" }
        if (idKey in seen || (vtecKey != null && vtecKey in seen)) {
            listOfNotNull(idKey, vtecKey).filter { it !in seen }.forEach { seen += it; keys += it }
            return@forEach
        }
        if (vtecKey != null) {
            seen += vtecKey
            keys += vtecKey
        }
        add(
            idKey,
            QueuedEvent(
                id = newId("a"),
                kind = "alert",
                title = alert.event,
                // The contract: alert items carry NWS text; the app shows headline, else description.
                body = (alert.headline ?: alert.description ?: "").take(MAX_ALERT_BODY),
                url = link,
                time = now.toString(),
                threadId = alert.id,
            ),
        )
    }
    if (sub.prefs.rainSoon && nowcast?.hasRainIn30(now) == true) {
        val key = "rain-" + now.atZone(zone).format(HOUR_BLOCK)
        add(key, QueuedEvent(id = newId("r"), kind = "rain", title = "", body = "", url = link, time = now.toString(), threadId = key))
    }
    if (sub.prefs.tonight) {
        // The first tick at or after 19:15 place-local that hasn't sent today (tonightSentOn is
        // stored with the subscription, so a restart doesn't send twice; ticks can't straddle it).
        // Past 23:00 the day's chance is gone: "tonight" at midnight would be noise.
        val local = now.atZone(zone)
        val t = local.toLocalTime()
        val today = local.toLocalDate().toString()
        if (!t.isBefore(TONIGHT_LOCAL) && t.isBefore(TONIGHT_LAST) && sub.tonightSentOn != today) {
            val dayKey = TONIGHT_PREFIX + today
            add(dayKey, QueuedEvent(id = newId("t"), kind = "tonight", title = "", body = "", url = link, time = now.toString(), threadId = dayKey))
        }
    }
    return events to keys
}

private const val MAX_ALERT_BODY = 2_000
private val TONIGHT_LOCAL: LocalTime = LocalTime.of(19, 15)
private val TONIGHT_LAST: LocalTime = LocalTime.of(23, 0)
internal const val TONIGHT_PREFIX = "tonight-"
private val HOUR_BLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyyMMddHH", Locale.ROOT)

/**
 * The mobile headline rule's server half: ≥0.1 mm in the next 30 minutes. Nowcast steps are 15
 * minutes apart, timestamped at their block start (unix seconds); the block containing the
 * present and the two ahead of it qualify.
 */
internal fun NowcastBody.hasRainIn30(now: Instant): Boolean = time.indices.any { i ->
    val lead = time[i] - now.epochSecond // seconds until this step's block starts
    lead <= 30L * 60 && lead >= -15L * 60 && (precipMm.getOrNull(i) ?: 0.0) >= 0.1
}

/** The place's zone for hour-block keys and 19:15-local; UTC when NWS won't say (no station grid). */
private suspend fun placeZone(services: Services, lat: Double, lon: Double): ZoneId =
    try {
        resolvePlace(services, lat, lon).point?.let { NwsApi.zoneOf(it) } ?: ZoneId.of("UTC")
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        ZoneId.of("UTC")
    }

/** Run a load, answering null to any failure except cancellation (upstream trouble is routine here). */
private suspend fun <T : Any> silent(load: suspend () -> T): T? =
    try {
        load()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }
