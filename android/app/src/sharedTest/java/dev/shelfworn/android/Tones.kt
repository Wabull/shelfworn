package dev.shelfworn.android

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * A made-up song that says how fast it is played, and from where. On the left, always the same note: how high it is heard is
 * the speed. On the right, one that climbs: how high it is, once the speed is known, is the place. tools/android-tones.mjs
 * writes the same in each format.
 */
object Tones {
    const val NOTE = 1000.0
    const val FIRST = 400.0
    const val CLIMB = 40.0
    const val LOUD = 0.25
    fun left(t: Double) = LOUD * sin(2 * PI * NOTE * t)
    fun right(t: Double) = LOUD * sin(2 * PI * (FIRST * t + CLIMB / 2 * t * t))

    fun window(rate: Int, seconds: Int): PcmWindow {
        val pcm = ShortArray(rate * seconds * 2)
        for (i in 0 until rate * seconds) { pcm[i * 2] = (left(i.toDouble() / rate) * 32767).toInt().toShort(); pcm[i * 2 + 1] = (right(i.toDouble() / rate) * 32767).toInt().toShort() }
        return PcmWindow(rate, 21).apply { clear(0); append(pcm, 0, rate * seconds) }
    }

    /** How high a clean note is, in hertz, by when it crosses zero. */
    fun pitch(sound: FloatArray, rate: Int): Double {
        var first = Double.NaN
        var last = 0.0
        var count = 0
        for (i in 1 until sound.size) if (sound[i - 1] < 0 && sound[i] >= 0) {
            last = i - 1 + sound[i - 1] / (sound[i - 1] - sound[i]).toDouble()
            if (first.isNaN()) first = last else count++
        }
        return if (count == 0) 0.0 else count * rate / (last - first)
    }
    /** The place in the song, out of what is heard on both sides. */
    fun place(left: FloatArray, right: FloatArray): Double {
        // The note on the left is the clock: a hand is not even, and both sides are heard as uneven as it is.
        val clock = crossings(left)
        val notes = crossings(right)
        fun time(at: Double): Double {
            val i = (clock.binarySearch(at).let { if (it < 0) -it - 2 else it }).coerceIn(0, clock.size - 2)
            return (i + (at - clock[i]) / (clock[i + 1] - clock[i])) / 2 / NOTE
        }
        val inside = notes.filter { it >= clock.first() && it <= clock.last() }
        return ((inside.size - 1) / 2.0 / (time(inside.last()) - time(inside.first())) - FIRST) / CLIMB
    }
    private fun crossings(sound: FloatArray) = (1 until sound.size).filter { (sound[it - 1] < 0) != (sound[it] < 0) }.map { it - 1 + sound[it - 1] / (sound[it - 1] - sound[it]).toDouble() }

    /**
     * How much the worst click has of what no note of these has: what changes from one sample to the next. A cut of height h
     * gives 3h, and the notes themselves next to nothing.
     */
    fun click(sound: FloatArray, from: Int = 0, to: Int = sound.size): Double {
        var worst = 0.0
        for (i in max(2, from) until minOf(to, sound.size - 2)) worst = max(worst, abs(sound[i - 2] - 4.0 * sound[i - 1] + 6.0 * sound[i] - 4.0 * sound[i + 1] + sound[i + 2]))
        return worst
    }
    fun loudness(sound: FloatArray, from: Int = 0, to: Int = sound.size): Double { var sum = 0.0; for (i in from until to) sum += sound[i] * sound[i]; return sqrt(sum / max(1, to - from)) }
    fun side(both: FloatArray, side: Int) = FloatArray(both.size / 2) { both[it * 2 + side] }
}

/** A hand over a [Voice], with no telephone: the sound comes out as fast as it can be worked out. */
class Bench(val voice: Voice, val rate: Int = 48000, private val block: Int = 192) {
    private val heard = ArrayList<FloatArray>()
    private var clock = 0.0
    /** Milliseconds since the start. */
    val now get() = clock
    /** Until when the hand was already told of: what it does next goes on from there. */
    private var said = 0.0
    /** Seconds of music it was turned by, in all. */
    var turned = 0.0; private set

    /** Turns the disc at `speed`, as many times a second as a touch screen says so, for some seconds. */
    fun hand(seconds: Double, every: Double = 1000.0 / 120, jitter: Double = 0.0, speed: (Double) -> Double) {
        val end = clock + seconds * 1000
        val start = clock
        if (clock - said > 3 * every) said = clock
        var next = said + every
        var odd = 1
        while (clock < end) {
            while (clock >= next + odd * jitter) {
                val by = speed((next - start) / 1000) * (next - said) / 1000
                voice.turn(by, next)
                turned += by
                said = next
                next += every
                odd = -odd
            }
            wait(0.0)
        }
    }
    /** Nobody touches anything; at least one block. */
    fun wait(seconds: Double) {
        val end = clock + seconds * 1000
        do {
            val out = FloatArray(block * 2)
            voice.render(out, block)
            heard.add(out)
            clock += block * 1000.0 / rate
        } while (clock < end)
    }
    fun frames() = heard.size * block
    fun side(side: Int, from: Int = 0): FloatArray { val all = FloatArray(frames()); heard.forEachIndexed { b, o -> for (i in 0 until block) all[b * block + i] = o[i * 2 + side] }; return all.copyOfRange(from, all.size) }
}
