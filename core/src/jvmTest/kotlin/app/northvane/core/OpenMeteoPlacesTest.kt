package app.northvane.core

import app.northvane.core.owm.OpenMeteoPlaces
import kotlin.test.Test
import kotlin.test.assertEquals

class OpenMeteoPlacesTest {
    @Test
    fun `US and Canada come first, broken entries are skipped`() {
        val json = """{"results":[
            {"name":"Paris","latitude":48.85,"longitude":2.35,"admin1":"Île-de-France","country_code":"FR"},
            {"name":"Paris","latitude":33.66,"longitude":-95.56,"admin1":"Texas","country_code":"US"},
            {"name":"Nowhere","latitude":120.0,"longitude":0.0},
            {"latitude":1.0,"longitude":1.0},
            {"name":"Atoll","latitude":1.0,"longitude":1.0}
        ],"generationtime_ms":0.5}"""
        val places = OpenMeteoPlaces.parse(json)
        assertEquals(listOf("Paris, Texas, US", "Paris, Île-de-France, FR", "Atoll"), places.map { it.name })
        assertEquals(33.66, places.first().latitude, 0.0)
    }

    @Test
    fun `no matches`() = assertEquals(emptyList<Any>(), OpenMeteoPlaces.parse("""{"generationtime_ms":0.5}"""))
}
