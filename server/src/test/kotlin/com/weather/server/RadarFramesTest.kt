package com.weather.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/** The contract's -mNN layer rule for the IEM frame clock. */
class RadarFramesTest {
    @Test
    fun twentyFourFramesAlignedToFiveMinutes() {
        val now = Instant.parse("2026-12-18T20:52:30Z")
        val frames = Radar.frames(now)
        assertEquals(24, frames.size)
        // Newest first: the latest 5-minute tick, then one every 5 minutes back.
        assertEquals(Instant.parse("2026-12-18T20:50:00Z").toEpochMilli(), frames.first().epochMs)
        assertEquals(frames.first().epochMs - 5L * 60_000, frames[1].epochMs)
        assertEquals("20:50", frames.first().label)
        assertEquals(Instant.parse("2026-12-18T18:55:00Z").toEpochMilli(), frames.last().epochMs)
        assertTrue(frames.map { it.epochMs }.isSortedDescending())
    }

    @Test
    fun layerSuffixFollowsTheMinuteTick() {
        val now = Instant.parse("2026-12-18T21:00:00Z")
        val frames = Radar.frames(now)
        // Plain layer at :00, -mNNm at the other ticks (mobile Radar.kt) — by the frame's UTC minute.
        assertEquals("nexrad-n0q-900913", frames.first().layer)
        assertEquals("21:00", frames.first().label)
        assertEquals("nexrad-n0q-900913-m55m", frames[1].layer) // :55 the hour before
        assertEquals("20:55", frames[1].label)
        assertEquals("nexrad-n0q-900913-m05m", frames[11].layer)
        assertEquals("20:05", frames[11].label)
        // The 24 frames span two hours: each of the twelve ticks appears exactly twice.
        assertEquals(12, frames.map { it.layer }.distinct().size)
        assertEquals(2, frames.groupingBy { it.layer }.eachCount().values.maxOf { it })
    }

    @Test
    fun hrrrLayersFollowTheRunAndOffset() {
        val init = Instant.parse("2026-12-18T21:00:00Z")
        val frames = Radar.futureFrames(init, Instant.parse("2026-12-18T21:07:00Z"))
        // IEM names a tile by model run and forecast minute (mobile Radar.kt "hrrr::REFD-F%04d-…").
        assertEquals(12, frames.size) // quarter-hours up to now+3 h
        assertEquals("hrrr::REFD-F0015-202612182100", frames.first().layer)
        assertEquals(init.plusSeconds(15 * 60).toEpochMilli(), frames.first().epochMs)
        assertEquals("21:15", frames.first().label)
        assertEquals("hrrr::REFD-F0180-202612182100", frames.last().layer)
        assertEquals("00:00", frames.last().label) // the label is the tile time in UTC
        assertTrue(frames.all { it.isForecast })
        // Near the run's 18 h horizon the tail runs out, then stops.
        assertEquals(5, Radar.futureFrames(init, init.plusSeconds(16 * 3600 + 45 * 60)).size)
        assertTrue(Radar.futureFrames(init, init.plusSeconds(19 * 3600)).isEmpty())
    }

    @Test
    fun parsesIemRunMetadataLeniently() {
        assertEquals(
            Instant.parse("2026-12-18T21:00:00Z"),
            Radar.parseRunInit(LenientJson.parseToJsonElement("""{"model_init_utc": "2026-12-18T21:00:00Z"}""")),
        )
        // Older IEM files drop the T and the Z (mobile parseIemTime accepts both).
        assertEquals(
            Instant.parse("2026-12-18T21:00:00Z"),
            Radar.parseRunInit(LenientJson.parseToJsonElement("""{"model_init_utc": "2026-12-18 21:00"}""")),
        )
        assertNull(Radar.parseRunInit(LenientJson.parseToJsonElement("""{"model_init_utc": "yesterday"}""")))
        assertNull(Radar.parseRunInit(LenientJson.parseToJsonElement("""{}""")))
    }

    private fun List<Long>.isSortedDescending() = indices.all { i -> i == 0 || this[i - 1] >= this[i] }
}
