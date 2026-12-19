package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** CO-OPS parsing: hilo rows (both time dialects), the nearest station, error bodies, latest water temp. */
class TidesParseTest {
    @Test
    fun hiloRowsBecomeContractEvents() {
        val json = """
        { "predictions": [
          {"t":"20261218 2354","type":"h","v":"2.314"},
          {"t":"2026-12-19 02:08","type":"L","v":"0.099"},
          {"t":"tomorrow","type":"h","v":"1"}
        ] }
        """
        val events = Tides.parsePredictions(LenientJson.parseToJsonElement(json))
        assertEquals(2, events.size)
        // The compact dialect the datagetter answers with, and the ISO one mobile sees, both parse.
        assertEquals("2026-12-18T23:54:00Z", events[0].t)
        assertEquals("high", events[0].type)
        assertEquals(2.31, events[0].heightM, 0.0001) // "2.314" → the contract's two decimals
        assertEquals("low", events[1].type)
        assertEquals(0.1, events[1].heightM, 0.0001)
    }

    @Test
    fun nearestStationWinsAndIsNamedLikeTheContract() {
        val json = """
        { "stationList": [
          {"stationId":"8510505","commonName":"Montauk Point","state":"NY","lat":41.05,"lon":-71.95,"stationType":"S"},
          {"stationId":"8518750","commonName":"The Battery","state":"NY","lat":40.7006,"lon":-74.0142,"stationType":"R"},
          {"stationId":"8770570","commonName":"Yorktown","state":"VA","lat":37.21,"lon":-76.52,"stationType":"R"}
        ] }
        """
        val station = Tides.parseNearestStation(LenientJson.parseToJsonElement(json), 40.70, -74.01)!!
        assertEquals("8518750", station.id)
        assertEquals("The Battery, NY", station.name)
        assertTrue(station.reference)
        assertEquals(0.4, station.distanceKm, 0.3) // haversine sanity: it is The Battery for Manhattan
    }

    @Test
    fun distantStationsAreNotNearby() {
        // Everything 40 km+ out drops even when the radius query let it through.
        val json = """{"stationList":[{"stationId":"1","commonName":"Far","lat":50.0,"lon":-74.0,"stationType":"R"}]}"""
        assertNull(Tides.parseNearestStation(LenientJson.parseToJsonElement(json), 40.70, -74.01))
        // Inland, the mdapi answers "stationList": null (verified live for Athens, GA).
        assertNull(Tides.parseNearestStation(LenientJson.parseToJsonElement("""{"stationList":null}"""), 33.9585, -83.3775))
    }

    @Test
    fun coopsErrorBodyRefusesAsUpstream() {
        val error = assertThrows(ApiError::class.java) {
            Tides.parsePredictions(LenientJson.parseToJsonElement("""{"error":{"message":" The station is not a valid station."}}"""))
        }
        assertEquals("upstream", error.code)
    }

    @Test
    fun waterTemperatureIsTheLatestDataRow() {
        val value = Tides.parseLatestValue(
            LenientJson.parseToJsonElement("""{"data":[{"t":"2026-12-19 01:12","v":"10.1","f":"0,0,0"}]}"""),
        )
        assertEquals(10.1, value!!, 0.0001)
        assertNull(Tides.parseLatestValue(LenientJson.parseToJsonElement("""{"data":[]}""")))
    }
}
