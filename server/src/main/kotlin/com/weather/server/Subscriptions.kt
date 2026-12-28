package com.weather.server

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom
import java.time.Duration
import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import org.slf4j.LoggerFactory

private val notifyLog = LoggerFactory.getLogger("samw.notify")

/**
 * Browser push subscriptions — the ONE stored exception to the server's no-visitor-data rule
 * (docs/server-api.md "Notifications"). Everything about them lives in this file's JSON under
 * `$SAMW_DATA_DIR/subscriptions.json` (mode 0600, atomic rewrite): deleting it — or the volume —
 * erases every subscription, and the server comes back up clean. No IP addresses are kept, and
 * history is bounded to each subscription's queue and dedup-key list.
 */
@Serializable
data class PushPlace(val lat: Double, val lon: Double, val name: String? = null)

@Serializable
data class PushPrefs(
    // The contract's example doubles as the default set: alerts of the two big classes and the
    // rain heads-up on, the quiet categories off.
    val warning: Boolean = true,
    val watch: Boolean = true,
    val advisory: Boolean = false,
    val statement: Boolean = false,
    val rainSoon: Boolean = true,
    val tonight: Boolean = false,
)

/** One queued event: the trigger itself, ≤12 h old, unread until the browser comes back. */
@Serializable
data class QueuedEvent(
    val id: String,
    /** "alert" | "rain" | "tonight" (contract): rain and tonight carry only the trigger, the
     *  app composes their wording from live data so the text never disagrees with the page. */
    val kind: String,
    val title: String,
    val body: String,
    val url: String,
    val time: String,
    val threadId: String? = null,
    val read: Boolean = false,
)

@Serializable
data class Subscription(
    val token: String,
    val endpoint: String,
    val p256dh: String,
    val auth: String,
    val name: String? = null,
    val place: PushPlace,
    val prefs: PushPrefs = PushPrefs(),
    val queue: MutableList<QueuedEvent> = mutableListOf(),
    val dedup: MutableList<String> = mutableListOf(),
    val createdAt: String,
    /** Failed-push pokes retry at most [MAX_PUSH_RETRIES] more ticks, then drop. */
    val retryCount: Int = 0,
    /** The place-local date (yyyy-MM-dd) the last "tonight" event was queued: one a day, across restarts. */
    val tonightSentOn: String? = null,
) {
    internal fun deepCopy(): Subscription = copy(
        prefs = prefs.copy(),
        queue = queue.map { it.copy() }.toMutableList(),
        dedup = dedup.toMutableList(),
    )
}

/** The whole store, held in RAM and rewritten atomically after every mutation. */
class Subscriptions(private val dataDir: File, private val maxItems: Int = DEFAULT_MAX_ITEMS) {
    val file = File(dataDir, "subscriptions.json")
    private val lock = Any()
    private var items: MutableList<Subscription> = load()

    private fun load(): MutableList<Subscription> {
        if (!file.isFile) return mutableListOf()
        return runCatching {
            LenientJson.decodeFromString(ListSerializer(Subscription.serializer()), file.readText()).toMutableList()
        }.getOrElse {
            // A corrupt store is erased, never fatal (the contract's wipe-and-move-on promise).
            notifyLog.warn("subscriptions.json could not be read; starting with no subscriptions")
            mutableListOf()
        }
    }

    /** Snapshot copies: callers (the scheduler) work offline, then commit through the methods below. */
    fun snapshot(): List<Subscription> = synchronized(lock) { items.map { it.deepCopy() } }

    /** Upsert by endpoint (the endpoint is itself the secret): a returning browser keeps its token. */
    fun subscribe(endpoint: String, p256dh: String, auth: String, name: String?, place: PushPlace, prefs: PushPrefs): String =
        synchronized(lock) {
            val existing = items.indexOfFirst { it.endpoint == endpoint }
            // A returning browser may always update itself; a new one only while there's room.
            if (existing < 0 && items.size >= maxItems) {
                throw ApiError.unavailable("subscriptions_full", "This server isn't taking more push subscriptions right now.")
            }
            val previous = existing.takeIf { it >= 0 }?.let { items[it] }
            val sub = Subscription(
                token = previous?.token ?: newToken(),
                endpoint = endpoint,
                p256dh = p256dh,
                auth = auth,
                name = name,
                place = place,
                prefs = prefs,
                queue = previous?.queue ?: mutableListOf(),
                dedup = previous?.dedup ?: mutableListOf(),
                createdAt = previous?.createdAt ?: Instant.now().toString(),
                tonightSentOn = previous?.tonightSentOn,
                retryCount = 0, // fresh keys: any earlier push trouble starts over
            )
            if (existing >= 0) items[existing] = sub else items += sub
            saveLocked()
            sub.token
        }

    fun removeByEndpoint(endpoint: String): Boolean = synchronized(lock) {
        if (!items.removeAll { it.endpoint == endpoint }) return false // idempotent: nothing stored, nothing to do
        saveLocked()
        true
    }

    fun removeByToken(token: String) = synchronized(lock) {
        if (items.removeAll { it.token == token }) saveLocked()
    }

    fun findByToken(token: String): Subscription? = synchronized(lock) { items.firstOrNull { it.token == token }?.deepCopy() }

    fun setRetry(token: String, count: Int) = replace(token) { it.copy(retryCount = count) }

    /** Queue events (bounded, oldest first) and record their dedup keys (bounded too). */
    fun appendEvents(token: String, events: List<QueuedEvent>, dedupKeys: List<String>) = replace(token) { sub ->
        sub.copy(
            queue = (sub.queue + events).takeLast(QUEUE_MAX).toMutableList(),
            dedup = (sub.dedup + dedupKeys).takeLast(DEDUP_MAX).toMutableList(),
            tonightSentOn = events.lastOrNull { it.kind == "tonight" }?.threadId?.removePrefix(TONIGHT_PREFIX) ?: sub.tonightSentOn,
        )
    }

    /**
     * The pending endpoint's read: unread items no older than 12 h, newest first, capped at 12 —
     * and fetching marks them read (contract: everything it considered, so no second page of
     * yesterday's warnings arrives on the next poll). Read items past a day are dropped to bound
     * the file. Null when the token is unknown.
     */
    fun pending(token: String, now: Instant): List<QueuedEvent>? = synchronized(lock) {
        val index = items.indexOfFirst { it.token == token }
        if (index < 0) return null
        val sub = items[index]
        val eligible = sub.queue
            .filter { event ->
                val age = ageSeconds(event.time, now) ?: return@filter false
                !event.read && age < PENDING_MAX_AGE_SECONDS
            }
            .sortedByDescending { it.time }
        val visible = eligible.take(PENDING_MAX_ITEMS)
        val fetchedIds = eligible.map { it.id }.toHashSet()
        val kept = sub.queue
            .map { if (it.id in fetchedIds) it.copy(read = true) else it }
            .filter { (ageSeconds(it.time, now) ?: Long.MAX_VALUE) < QUEUE_PRUNE_AGE_SECONDS }
        if (visible.isNotEmpty()) {
            items[index] = sub.copy(queue = kept.toMutableList())
            saveLocked()
        }
        visible
    }

    private fun replace(token: String, mutate: (Subscription) -> Subscription) {
        synchronized(lock) {
            val index = items.indexOfFirst { it.token == token }
            if (index < 0) return
            items[index] = mutate(items[index])
            saveLocked()
        }
    }

    private fun saveLocked() = writeAtomically(file, LenientJson.encodeToString(ListSerializer(Subscription.serializer()), items))

    private companion object {
        const val DEFAULT_MAX_ITEMS = 500
        const val QUEUE_MAX = 24
        const val DEDUP_MAX = 128
        const val PENDING_MAX_ITEMS = 12
        const val PENDING_MAX_AGE_SECONDS = 12L * 3_600
        const val QUEUE_PRUNE_AGE_SECONDS = 48L * 3_600

        /** Seconds since the item's ISO timestamp; null when it can't be read as one. */
        fun ageSeconds(iso: String, now: Instant): Long? =
            runCatching { Duration.between(Instant.parse(iso), now).seconds }.getOrNull()
    }
}

/** 128 bits of randomness as hex: the subscription token the pending endpoint authenticates with. */
internal fun newToken(): String = randomHex(16)

/** Short unique ids for queue items. */
internal fun newId(prefix: String): String = prefix + randomHex(8)

private fun randomHex(bytes: Int): String {
    val buffer = ByteArray(bytes)
    SecureRandom().nextBytes(buffer)
    return buffer.joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }
}

/**
 * The store's write discipline (subscriptions.json and vapid.json alike): a temp file in the same
 * directory, owner-only permissions, then an atomic rename. Falls back to plain replace, then to
 * the non-POSIX setReadable/setWritable owner dance, so the invariant survives odd platforms.
 */
internal fun writeAtomically(file: File, text: String) {
    val dir = file.parentFile
    if (dir != null && !dir.isDirectory) dir.mkdirs()
    val tmp = File(dir ?: File("."), file.name + ".tmp")
    try {
        tmp.writeText(text)
        restrictToOwner(tmp)
        try {
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (e: AtomicMoveNotSupportedException) {
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
        restrictToOwner(file)
    } catch (e: IOException) {
        tmp.delete()
        throw e
    }
}

internal fun restrictToOwner(file: File) {
    try {
        Files.setPosixFilePermissions(file.toPath(), PosixFilePermissions.fromString("rw-------"))
    } catch (e: Exception) {
        // No POSIX (Windows, odd mounts): best-effort with the java.io knobs.
        file.setReadable(false, false)
        file.setReadable(true, true)
        file.setWritable(false, false)
        file.setWritable(true, true)
        file.setExecutable(false, false)
    }
}
