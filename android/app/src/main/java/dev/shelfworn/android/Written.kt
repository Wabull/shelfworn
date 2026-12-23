package dev.shelfworn.android

import kotlin.math.max

/**
 * What was given to Android to be heard, block by block, to know what of it is being heard at each moment. The thread that
 * makes the sound writes it, and any other may ask.
 */
class Written(private val rate: Int) {
    /** Where in the music it is, and how fast it goes. */
    class Place(val frame: Double, val rate: Double)
    /** Android said that this frame was heard at this moment. */
    private class Stamp(val frame: Long, val nanos: Long)
    private val ends = LongArray(BLOCKS)
    private val places = DoubleArray(BLOCKS)
    private val rates = DoubleArray(BLOCKS)
    @Volatile private var blocks = 0L
    @Volatile private var stamp: Stamp? = null
    /** Frames that wait in Android before they are heard, as long as it does not say when. */
    @Volatile var buffered = 0
    private var total = 0L
    /** Frames that were given to the ways out there were before this one. */
    private var before = 0L

    /** A new way out, which counts from 0. Here they go on from the last one, or whoever waits for a frame would wait for it again. */
    fun opened() { before = total; stamp = null }
    /** `place`: where the music is after it, or not a number when it is silence. */
    fun wrote(count: Int, place: Double, speed: Double) {
        val k = (blocks % BLOCKS).toInt()
        total += count
        ends[k] = total; places[k] = place; rates[k] = speed
        blocks++
    }
    /** `frame` is counted by the way out that is open. */
    fun stamped(frame: Long, nanos: Long) { stamp = Stamp(before + frame, nanos) }

    fun frames(): Long = blocks.let { if (it == 0L) 0 else ends[((it - 1) % BLOCKS).toInt()] }
    /** The frame that sounds at this moment, of those that were written. */
    private fun sounding(nanos: Long): Double {
        val s = stamp ?: return (frames() - buffered - rate / 50).toDouble()
        return s.frame + (nanos - s.nanos) * rate / 1e9
    }
    /** Seconds from being written to being heard. */
    fun delay(nanos: Long): Double = ((frames() - sounding(nanos)) / rate).coerceIn(0.0, 0.6)
    /** When what is written now will be heard. */
    fun heardAt(frame: Long): Long? = stamp?.let { it.nanos + ((frame - it.frame) * 1e9 / rate).toLong() }
    /** Where in the music is what is heard at this moment, if it was written after `since`. */
    fun heard(nanos: Long, since: Long): Place? {
        val now = sounding(nanos)
        val last = blocks - 1
        if (last < 0 || now < since) return null
        var i = last
        while (i > 0 && i > last - BLOCKS + 8 && ends[((i - 1) % BLOCKS).toInt()] > now) i--
        val k = (i % BLOCKS).toInt()
        val j = ((i - 1 + BLOCKS) % BLOCKS).toInt()
        if (places[k].isNaN()) return null
        if (i == 0L || i <= last - BLOCKS + 8 || places[j].isNaN()) return Place(places[k], rates[k])
        val part = ((now - ends[j]) / max(1L, ends[k] - ends[j])).coerceIn(0.0, 1.0)
        return Place(places[j] + (places[k] - places[j]) * part, rates[k])
    }
    private companion object { const val BLOCKS = 1024 }
}
