package app.northvane.weather.glance

import app.northvane.core.model.AlertCategory
import app.northvane.core.model.WeatherSnapshot
import app.northvane.core.outlook.TodayHeadline
import app.northvane.core.util.UnitFormatter
import app.northvane.core.time.*

/** One short weather line ("54°. Rain from 3 PM") and when it stops being worth showing. */
data class WeatherGlance(val text: String, val validUntil: Instant) {
    companion object {
        /** Older forecasts than this aren't shown; the widget also marks them as old. */
        val MAX_AGE: Duration = Duration.ofHours(2)

        /**
         * The line for [snapshot], or null when it is too old or has nothing to
         * say. An active warning's name takes the headline's place. No place
         * name: the line can show on a locked phone.
         */
        fun from(
            snapshot: WeatherSnapshot,
            now: Instant,
            zone: ZoneId,
            f: UnitFormatter,
            clock: (Instant) -> String,
            hour: (Instant) -> String,
        ): WeatherGlance? {
            var validUntil = snapshot.fetchedAt.plus(MAX_AGE)
            if (!validUntil.isAfter(now)) return null
            val temperature = (snapshot.current?.temperatureC
                ?: snapshot.hourly.firstOrNull { it.time.plusSeconds(3600).isAfter(now) }?.temperatureC)
                ?.let { f.temperature(it) }
            val warning = snapshot.alerts.firstOrNull {
                it.category == AlertCategory.WARNING && (it.ends ?: it.expires)?.isAfter(now) != false
            }
            // A warning that ends sooner takes its line with it.
            (warning?.ends ?: warning?.expires)?.let { if (it < validUntil) validUntil = it }
            val next = warning?.event
                ?: TodayHeadline.write(snapshot.hourly, snapshot.daily, now, zone, f, clock, hour, maxSentences = 1).firstOrNull()?.trimEnd('.')
            val text = listOfNotNull(temperature, next).filter { it.isNotBlank() }.joinToString(". ")
            return if (text.isEmpty()) null else WeatherGlance(text, validUntil)
        }
    }
}
