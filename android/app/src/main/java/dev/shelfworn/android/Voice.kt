package dev.shelfworn.android

import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Decoded music around where the disc is: one stretch with no holes, of 16-bit stereo. One thread writes it and another
 * reads it, with no lock: what is dropped is always the end that is farthest from the reader.
 * A frame is one sample of both sides; its number is its place in the file.
 */
class PcmWindow(val rate: Int, power: Int = 20) {
    val size = 1 shl power
    private val mask = size - 1
    private val data = ShortArray(size * 2)
    /** The first frame there is. */
    @Volatile var from = 0L; private set
    /** The one after the last. */
    @Volatile var to = 0L; private set

    fun clear(at: Long) { to = at; from = at }
    fun left(frame: Long) = data[(frame.toInt() and mask) * 2].toInt()
    fun right(frame: Long) = data[(frame.toInt() and mask) * 2 + 1].toInt()
    fun mono(frame: Long, count: Int) = FloatArray(count) { val i = ((frame + it).toInt() and mask) * 2; (data[i] + data[i + 1]) / 65536f }
    private fun put(frame: Long, source: ShortArray, first: Int, count: Int) {
        var done = 0
        while (done < count) {
            val at = (frame + done).toInt() and mask
            val now = min(count - done, size - at)
            System.arraycopy(source, (first + done) * 2, data, at * 2, now * 2)
            done += now
        }
    }
    fun append(source: ShortArray, first: Int, count: Int) {
        if (to + count - from > size) from = to + count - size
        put(to, source, first, count)
        to += count
    }
    fun prepend(source: ShortArray, first: Int, count: Int) {
        if (to - (from - count) > size) to = from - count + size
        put(from - count, source, first, count)
        from -= count
    }
}

/** The same music twice, decoded from two places or by two hands: how far one is from the other. */
object Alignment {
    private const val COARSE = 8
    class Found(val at: Int, val likeness: Double)

    /** Where in `inside` the whole of `what` is. A likeness of 1 is the same; in silence there is nothing to find, and it is 0. */
    fun find(what: FloatArray, inside: FloatArray): Found {
        val near = best(thin(what), thin(inside), 0, (inside.size - what.size) / COARSE).at * COARSE
        return best(what, inside, max(0, near - 2 * COARSE), min(inside.size - what.size, near + 2 * COARSE))
    }
    private fun thin(all: FloatArray) = FloatArray(all.size / COARSE) { i -> var sum = 0f; for (k in 0 until COARSE) sum += all[i * COARSE + k]; sum / COARSE }
    private fun best(what: FloatArray, inside: FloatArray, first: Int, last: Int): Found {
        var mine = 0.0
        for (x in what) mine += x * x
        var at = first
        var top = 0.0
        for (lag in first..last) {
            var both = 0.0
            var other = 0.0
            for (i in what.indices) { val x = inside[lag + i]; both += what[i] * x; other += x * x }
            val likeness = if (mine < 1e-7 * what.size || other < 1e-7 * what.size) 0.0 else both / sqrt(mine * other)
            if (likeness > top) { top = likeness; at = lag }
        }
        return Found(at, top)
    }
}

/**
 * The needle. Follows a hand over a [PcmWindow], or goes on by itself at normal speed, and gives what is heard.
 * [render] is for the thread that makes the sound; everything else is for the one that gives the orders.
 */
class Voice(private val outRate: Int) {
    private sealed interface Order
    private class Start(val window: PcmWindow, val at: Double) : Order
    private object Grab : Order
    private class Turn(val by: Double, val at: Double) : Order
    private object Release : Order
    private class Nudge(val by: Double) : Order
    private class Fade(val to: Float, val seconds: Double) : Order

    private val orders = ConcurrentLinkedQueue<Order>()
    /** At this frame, with the hand on the disc, coming in from silence. */
    fun start(window: PcmWindow, frame: Double) { orders.add(Start(window, frame)) }
    fun grab() { orders.add(Grab) }
    /** Seconds of music, signed, and when the hand did it, in milliseconds of any clock. */
    fun turn(by: Double, at: Double) { orders.add(Turn(by, at)) }
    fun release() { orders.add(Release) }
    /** Moves by these seconds without anybody noticing: a little faster or slower for a while. */
    fun nudge(by: Double) { orders.add(Nudge(by)) }
    fun fade(to: Float, seconds: Double) { orders.add(Fade(to, seconds)) }

    /** The frame of the window under the needle. */
    @Volatile var position = 0.0; private set
    /** Music per second: 1 is normal, 0 is still, less is backwards. */
    @Volatile var rate = 0.0; private set
    /** Let go, back at normal speed, and with no nudge pending. */
    @Volatile var steady = false; private set
    @Volatile var silent = true; private set

    private var window: PcmWindow? = null
    private var step = 1.0
    private var held = false
    private var place = 0.0
    private var speed = 0.0
    private var hand = 0.0      // where the hand has taken the disc
    private var ramp = 0.0      // on its way there, at an even pace
    private var pace = 0.0
    private var soft = 0.0      // the ramp with its corners rounded once; `place` is twice
    private var lastTurn = Double.NaN
    private var level = 0f
    private var levelTo = 0f
    private var levelStep = 0f
    private var owed = 0.0
    private val follow = 1 - exp(-1 / (FOLLOW * outRate))
    private val motor = 1 - exp(-1 / (MOTOR * outRate))
    private val coast = 1 - exp(-1 / (COAST * outRate))
    private val nudging = 1 - exp(-1 / (0.05 * outRate))

    private fun obey() {
        var by = 0.0
        var since = 0.0
        var turned = false
        while (true) {
            when (val order = orders.poll() ?: break) {
                is Start -> {
                    window = order.window
                    step = order.window.rate.toDouble() / outRate
                    place = order.at; speed = 1.0; owed = 0.0
                    level = 0f; levelTo = 1f; levelStep = (1 / (FADE_IN * outRate)).toFloat()
                    takeHold()
                }
                Grab -> takeHold()
                is Turn -> if (held) {
                    val gap = order.at - lastTurn
                    since += if (gap.isNaN() || gap > 60) 16.0 else gap.coerceIn(2.0, 50.0)
                    lastTurn = order.at
                    by += order.by
                    turned = true
                }
                Release -> { held = false; speed = speed.coerceIn(-THROWN, THROWN); owed = 0.0; turned = false; by = 0.0; since = 0.0 }
                is Nudge -> owed = order.by * outRate * step
                is Fade -> { levelTo = order.to; levelStep = (1 / (order.seconds * outRate)).toFloat() }
            }
        }
        if (turned) {
            hand += by * step * outRate
            // A little longer than what it took the hand: the next turn then arrives before this one is over, and the pace is even.
            pace = (hand - ramp) / (since / 1000 * SLACK * outRate)
        }
    }
    private fun takeHold() {
        held = true
        owed = 0.0
        lastTurn = Double.NaN
        // The disc stops under the hand in a few milliseconds, and not at once: from the speed it had.
        soft = place + speed * step / follow
        ramp = soft + speed * step / follow
        hand = ramp
        pace = 0.0
    }

    /** `frames` of stereo, from -1 to 1. */
    fun render(out: FloatArray, frames: Int) {
        obey()
        val music = window
        if (music == null || (level == 0f && levelTo == 0f)) {
            out.fill(0f, 0, frames * 2)
            silent = true
            return
        }
        silent = false
        val most = MOST * step
        // Read once: what is there now stays there for all of this block.
        val low = (music.from + EDGE).toDouble()
        val high = max(low, (music.to - EDGE).toDouble())
        for (i in 0 until frames) {
            val before = place
            if (held) {
                if (ramp != hand) {
                    val move = pace.coerceIn(-most, most)
                    ramp = if (abs(hand - ramp) <= abs(move) || move == 0.0) hand else ramp + move
                }
                // At either end of what there is the disc slips under the hand.
                if (ramp < low) { ramp = low; if (hand < low) hand = low }
                if (ramp > high) { ramp = high; if (hand > high) hand = high }
                soft += follow * (ramp - soft)
                place += follow * (soft - place)
                speed = (place - before) / step
            } else {
                speed += (if (speed > CAUGHT_BACK && speed < CAUGHT_ON) motor else coast) * (1 - speed)
                if (abs(1 - speed) < 0.002) speed = 1.0
                var move = speed * step
                if (owed != 0.0) {
                    val some = (owed * nudging).coerceIn(-NUDGE * step, NUDGE * step)
                    if (abs(owed) < 0.02) owed = 0.0 else { owed -= some; move += some }
                }
                // Comes to a stop at the end of what there is, and goes on when there is more.
                val room = (if (move > 0) high - place else place - low) * follow
                if (room < abs(move)) { move = if (move > 0) max(0.0, room) else -max(0.0, room); speed = move / step }
                place += move
            }
            if (level != levelTo) level = if (level < levelTo) min(levelTo, level + levelStep) else max(levelTo, level - levelStep)
            // A needle hears the groove move: a disc that is still makes no sound, and one that turns round goes through silence.
            val x = min(1.0, abs(speed) / QUIET)
            read(music, place, abs(place - before), (level * x * x * (3 - 2 * x)) / 32768, out, i * 2)
        }
        position = place
        rate = speed
        steady = !held && speed == 1.0 && owed == 0.0
    }

    /** Between samples, with what would fold back taken out when it goes fast. */
    private fun read(music: PcmWindow, at: Double, stride: Double, gain: Double, out: FloatArray, o: Int) {
        if (gain == 0.0) { out[o] = 0f; out[o + 1] = 0f; return }
        val cut = 1 / stride.coerceIn(1.0, WIDEST)
        val reach = CROSSINGS / cut
        var frame = ceil(at - reach).toLong()
        val last = floor(at + reach).toLong()
        var left = 0.0
        var right = 0.0
        var x = (frame - at) * cut * FINE
        while (frame <= last) {
            val place = abs(x)
            val k = place.toInt()
            if (k < KERNEL.size - 1) {
                val weight = KERNEL[k] + (KERNEL[k + 1] - KERNEL[k]) * (place - k)
                left += weight * music.left(frame)
                right += weight * music.right(frame)
            }
            frame++
            x += cut * FINE
        }
        out[o] = (left * cut * gain).toFloat()
        out[o + 1] = (right * cut * gain).toFloat()
    }

    companion object {
        // The disc is drawn with these same numbers: one that was thrown slides over the platter first, and then is caught by it.
        /** Seconds the platter takes to bring it back, to a third of the way. */
        const val MOTOR = 0.075
        private const val COAST = 0.32
        private const val CAUGHT_BACK = -0.25
        private const val CAUGHT_ON = 1.6
        private const val THROWN = 8.0
        private const val FOLLOW = 0.003
        private const val SLACK = 1.3
        private const val FADE_IN = 0.006
        private const val MOST = 16.0
        private const val WIDEST = 12.0
        private const val QUIET = 0.12
        private const val NUDGE = 0.015
        private const val CROSSINGS = 8
        private const val FINE = 512
        const val EDGE = 1024L
        private val KERNEL = DoubleArray(CROSSINGS * FINE + 1) { i ->
            val x = i.toDouble() / FINE
            val w = x / CROSSINGS
            (if (i == 0) 1.0 else sin(PI * x) / (PI * x)) * (0.42 + 0.5 * cos(PI * w) + 0.08 * cos(2 * PI * w))
        }
    }
}
