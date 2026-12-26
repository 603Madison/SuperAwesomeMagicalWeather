package app.northvane.core.owm

import app.northvane.core.json.NorthvaneJson
import app.northvane.core.net.HttpEngine
import app.northvane.core.net.HttpUrl.Companion.toHttpUrl
import app.northvane.core.net.Request
import app.northvane.core.net.fetch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/** Place search by name or ZIP/postal code through Open-Meteo's free geocoder. Only the typed text is sent. */
class OpenMeteoPlaces(private val http: HttpEngine) {
    suspend fun search(query: String, language: String): List<PlaceResult> {
        val url = "https://geocoding-api.open-meteo.com/v1/search".toHttpUrl().newBuilder()
            .addQueryParameter("name", query)
            .addQueryParameter("count", "10")
            .addQueryParameter("language", language.ifBlank { "en" })
            .addQueryParameter("format", "json")
            .build()
        val response = http.fetch(Request.Builder().url(url.toString()).build(), maxBytes = 256L * 1024)
        return if (response.code in 200..299) parse(response.body) else emptyList()
    }

    companion object {
        fun parse(json: String): List<PlaceResult> {
            val results = ((NorthvaneJson.parseToJsonElement(json) as? JsonObject)?.get("results") as? JsonArray).orEmpty()
            fun JsonObject.text(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
            fun JsonObject.number(key: String) = (this[key] as? JsonPrimitive)?.doubleOrNull
            return results.mapNotNull { it as? JsonObject }.mapNotNull { o ->
                val lat = o.number("latitude")?.takeIf { it in -90.0..90.0 } ?: return@mapNotNull null
                val lon = o.number("longitude")?.takeIf { it in -180.0..180.0 } ?: return@mapNotNull null
                val name = o.text("name") ?: return@mapNotNull null
                val country = o.text("country_code")
                val label = listOfNotNull(name, o.text("admin1"), country).filter { it.isNotBlank() }.joinToString(", ")
                PlaceResult(label, lat, lon) to country
            }
                // NWS and Environment Canada cover the US and Canada best: list those first.
                .sortedBy { (_, country) -> if (country == "US" || country == "CA") 0 else 1 }
                .map { it.first }
        }
    }
}
