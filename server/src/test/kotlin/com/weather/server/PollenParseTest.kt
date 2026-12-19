package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Google Pollen's dailyInfo stub: per-day types, today's maxima, category wording (docs /api/pollen). */
class PollenParseTest {
    private val stub = """
    { "location": {"locationName": "Athens, GA"},
      "dailyInfo": [
        {"date": {"year": 2026, "month": 12, "day": 19},
         "pollenTypeInfo": [
           {"code": "TREE", "displayName": "Tree", "indexInfo": {"value": 4, "category": "HIGH"}},
           {"code": "TREE", "displayName": "Tree", "indexInfo": {"value": 3, "category": "MEDIUM"}},
           {"code": "GRASS", "displayName": "Grass", "indexInfo": {"value": 1, "category": "LOW"}},
           {"code": "MOULD", "displayName": "Mold", "indexInfo": {"value": 0, "category": "NONE"}}
         ]},
        {"date": {"year": 2026, "month": 12, "day": 20},
         "pollenTypeInfo": [
           {"code": "TREE", "displayName": "Tree", "indexInfo": {"value": 5, "category": "VERY_HIGH"}}
         ]}
      ] }
    """

    @Test
    fun daysCarryTypesAndOnlyTodayDrivesTheHeadlineIndexes() {
        val body = Pollen.parse(LenientJson.parseToJsonElement(stub))
        assertTrue(body.available)
        assertEquals(listOf("2026-12-19", "2026-12-20"), body.days.map { it.date })
        assertEquals(4, body.days.first().types.size)
        assertEquals("TREE", body.days.first().types.first().code)
        assertEquals(4.0, body.days.first().types.first().index!!, 0.001)
        assertEquals("High", body.days.first().types.first().category)
        // Maxima, today only: tomorrow's very-high tree count doesn't move treeIndex.
        assertEquals(4.0, body.treeIndex!!, 0.001)
        assertEquals(1.0, body.grassIndex!!, 0.001)
        assertNull(body.weedIndex)
    }

    @Test
    fun emptyAndBrokenAnswersParseAsNothing() {
        val body = Pollen.parse(LenientJson.parseToJsonElement("""{"location":{}}"""))
        assertTrue(body.days.isEmpty())
        assertNull(body.treeIndex)
    }

    @Test
    fun categoryWordsAreTitleCased() {
        assertEquals("Very High", Pollen.displayCategory("VERY_HIGH"))
        assertEquals("None", Pollen.displayCategory("NONE"))
        // Whatever Google sends that isn't an enum name comes out readable anyway.
        assertEquals("Fair", Pollen.displayCategory("fair"))
    }
}
