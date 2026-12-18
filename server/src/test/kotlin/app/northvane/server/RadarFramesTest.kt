package app.northvane.server

import org.junit.Assert.assertEquals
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

    private fun List<Long>.isSortedDescending() = indices.all { i -> i == 0 || this[i - 1] >= this[i] }
}
