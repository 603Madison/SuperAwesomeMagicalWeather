package app.northvane.weather.glance

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.UriMatcher
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.SystemClock
import android.text.format.DateFormat
import androidx.core.net.toUri
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.northvane.core.model.SavedLocation
import app.northvane.core.repo.attempt
import app.northvane.core.util.UnitFormatter
import app.northvane.weather.NorthvaneApp
import app.northvane.weather.ui.TimeFormat
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicLong
import app.northvane.core.time.*

/**
 * Hands the phone's own system one weather line for its lock screen, as on
 * SuperAwesomeMagicalMobile: `content://app.northvane.weather.glance/now` has
 * one row with [COLUMN_TEXT] and [COLUMN_VALID_UNTIL] (milliseconds since
 * 1970), or none when there is nothing fresh to show.
 *
 * The manifest asks readers for a permission only parts of the system can
 * hold, so other apps can't learn the weather (and so roughly the place) here.
 * It answers from the last downloaded forecast. An old one is refreshed in the
 * background, and whoever watches the address hears about the new line.
 */
class WeatherGlanceProvider : ContentProvider() {

    // Runs before the app's own onCreate, so the container doesn't exist yet.
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? {
        if (MATCHER.match(uri) != NOW) return null
        val app = context?.applicationContext ?: return null
        val cursor = MatrixCursor(arrayOf(COLUMN_TEXT, COLUMN_VALID_UNTIL), 1)
        cursor.setNotificationUri(app.contentResolver, URI)
        // The lock screen is waiting: better no line than a late one.
        val glance = runBlocking { withTimeoutOrNull(QUERY_TIMEOUT_MS) { attempt { read(app) }.getOrNull() } }
        if (glance != null) cursor.addRow(arrayOf<Any>(glance.text, glance.validUntil.toEpochMilli()))
        return cursor
    }

    private suspend fun read(context: Context): WeatherGlance? {
        val container = (context as NorthvaneApp).container
        val location = shownLocation(context) ?: return null
        val snapshot = container.weatherCache.read(location.id)
        val now = kotlin.time.Clock.System.now()
        if (GlanceRefreshWorker.isStale(snapshot?.fetchedAt, now)) GlanceRefreshWorker.request(context)
        if (snapshot == null) return null
        val zone = runCatching { ZoneId.of(snapshot.timeZoneId) }.getOrDefault(ZoneId.systemDefault())
        val time = TimeFormat(zone, DateFormat.is24HourFormat(context))
        return WeatherGlance.from(snapshot, now, zone, UnitFormatter(container.settings.settings.first().units), time::time, time::hour)
    }

    override fun getType(uri: Uri): String? =
        if (MATCHER.match(uri) == NOW) "vnd.android.cursor.item/vnd.$AUTHORITY.now" else null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0

    companion object {
        const val AUTHORITY = "app.northvane.weather.glance"
        const val COLUMN_TEXT = "text"
        const val COLUMN_VALID_UNTIL = "valid_until"
        val URI: Uri = "content://$AUTHORITY/now".toUri()

        private const val NOW = 1
        private const val QUERY_TIMEOUT_MS = 3_000L
        private val MATCHER = UriMatcher(UriMatcher.NO_MATCH).apply { addURI(AUTHORITY, "now", NOW) }

        /** Tells whoever watches the line that it may have changed. */
        fun notifyChanged(context: Context) {
            runCatching { context.contentResolver.notifyChange(URI, null) }
        }

        /** The place on the Today screen. */
        internal suspend fun shownLocation(context: Context): SavedLocation? {
            val container = (context.applicationContext as NorthvaneApp).container
            val selected = container.settings.settings.first().selectedLocationId
            val locations = container.locations.locations.first()
            return locations.firstOrNull { it.id == selected } ?: locations.firstOrNull()
        }
    }
}

/** Downloads the Today place's forecast once (within Backwoods limits), when the lock screen's line is getting old. */
class GlanceRefreshWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val container = (applicationContext as NorthvaneApp).container
        val location = WeatherGlanceProvider.shownLocation(applicationContext) ?: return Result.success()
        if (isStale(container.weatherCache.read(location.id)?.fetchedAt, kotlin.time.Clock.System.now())) {
            // Tells the widget, the tile and the lock screen by itself.
            attempt { container.weather.refresh(location) }
        }
        return Result.success()
    }

    companion object {
        private const val WORK = "glance-refresh"
        private const val MIN_GAP_MS = 15 * 60_000L
        private val lastRequest = AtomicLong(-MIN_GAP_MS)

        fun isStale(fetchedAt: Instant?, now: Instant): Boolean =
            fetchedAt == null || Duration.between(fetchedAt, now) > Duration.ofMinutes(45)

        /** At most every 15 minutes, so a failing download isn't repeated at each look at the phone. */
        fun request(context: Context) {
            val now = SystemClock.elapsedRealtime()
            val last = lastRequest.get()
            if (now - last < MIN_GAP_MS || !lastRequest.compareAndSet(last, now)) return
            val work = OneTimeWorkRequestBuilder<GlanceRefreshWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(WORK, ExistingWorkPolicy.KEEP, work)
        }
    }
}
