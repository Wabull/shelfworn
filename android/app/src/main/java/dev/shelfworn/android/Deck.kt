package dev.shelfworn.android

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/**
 * Listens to what the player sends to the phone's sound, only when it is told to: a piece of it after a seek, to know which
 * music it is, and which moment is being heard. The player is asked for one place, and may start at another nearby.
 */
@OptIn(UnstableApi::class)
class PlayerEar(sink: AudioSink) : ForwardingAudioSink(sink) {
    /** From `time`, in microseconds of the player's own clock. */
    class Piece(val time: Double, val rate: Int, val mono: FloatArray)
    private val kept = FloatArray(SKIPPED + LENGTH)
    private var count = 0
    private var began = 0L
    private var seen = C.TIME_UNSET
    private var rate = 0
    private var channels = 0
    private var encoding = C.ENCODING_PCM_16BIT
    private var listening = false
    private var flushed = false
    private var heardTime = C.TIME_UNSET
    private var heardAt = 0L

    /** From the next seek on. */
    @Synchronized fun listen() { listening = true; flushed = false; count = 0; seen = C.TIME_UNSET; heardTime = C.TIME_UNSET }
    @Synchronized fun stop() { listening = false }
    @Synchronized fun piece(): Piece? = if (listening && count == kept.size) Piece(began + SKIPPED * 1e6 / rate, rate, kept.copyOfRange(SKIPPED, count)) else null
    /** What was heard at this moment, in microseconds of the player's own clock. */
    @Synchronized fun heard(nanos: Long): Double? = if (heardTime == C.TIME_UNSET) null else heardTime + (nanos - heardAt) / 1000.0

    override fun configure(audioSinkConfig: AudioSink.AudioSinkConfig) {
        super.configure(audioSinkConfig)
        val format = audioSinkConfig.format
        synchronized(this) { rate = format.sampleRate; channels = format.channelCount; encoding = format.pcmEncoding; count = 0 }
    }
    override fun flush() {
        super.flush()
        synchronized(this) { if (listening) { flushed = true; count = 0; seen = C.TIME_UNSET; heardTime = C.TIME_UNSET } }
    }
    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        // The same one comes again until all of it was taken.
        synchronized(this) { if (listening && flushed && count < kept.size && presentationTimeUs != seen) { seen = presentationTimeUs; keep(buffer.duplicate().order(ByteOrder.nativeOrder()), presentationTimeUs) } }
        return super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
    }
    override fun getCurrentPositionUs(sourceEnded: Boolean): Long {
        val time = super.getCurrentPositionUs(sourceEnded)
        synchronized(this) { if (listening && flushed && time != AudioSink.CURRENT_POSITION_NOT_SET) { heardTime = time; heardAt = System.nanoTime() } }
        return time
    }
    private fun keep(buffer: ByteBuffer, time: Long) {
        val bytes = when (encoding) { C.ENCODING_PCM_16BIT -> 2; C.ENCODING_PCM_FLOAT -> 4; else -> return }
        if (channels < 1) return
        if (count == 0) began = time
        val sides = min(2, channels)
        var at = buffer.position()
        while (count < kept.size && at + bytes * channels <= buffer.limit()) {
            var sum = 0f
            for (c in 0 until sides) sum += if (bytes == 2) buffer.getShort(at + c * 2) / 32768f else buffer.getFloat(at + c * 4)
            kept[count++] = sum / sides
            at += bytes * channels
        }
    }
    private companion object {
        /** A decoder that starts in the middle takes a moment to be right. */
        const val SKIPPED = 6144
        const val LENGTH = 4096
    }
}

/** The renderers of the player, with an ear at their end. */
@OptIn(UnstableApi::class)
class HeardRenderers(context: Context) : DefaultRenderersFactory(context) {
    lateinit var ear: PlayerEar private set
    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParams: Boolean): AudioSink =
        PlayerEar(super.buildAudioSink(context, enableFloatOutput, enableAudioOutputPlaybackParams)!!).also { ear = it }
}

/** The disc's own way out to the phone's sound, with as little waiting in it as Android allows. */
class DeckOutput(context: Context) : Thread("disc") {
    private val audio = context.getSystemService(AudioManager::class.java)
    val rate = audio.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull() ?: 48000
    val burst = (audio.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER)?.toIntOrNull() ?: 256).coerceIn(48, 2048)
    val voice = Voice(rate)
    @Volatile private var over = false
    @Volatile var failed = false; private set
    /** What was given to Android, block by block, to know what of it is being heard. */
    private val ends = LongArray(BLOCKS)
    private val places = DoubleArray(BLOCKS)
    private val rates = DoubleArray(BLOCKS)
    @Volatile private var blocks = 0L
    @Volatile private var stamp: AudioTimestamp? = null
    @Volatile private var buffered = 0
    /** For whoever measures it. */
    @Volatile var about = ""; private set
    @Volatile var underruns = 0; private set

    fun close() { over = true }

    /** The frame that sounds at this moment, of those that were written. */
    private fun sounding(nanos: Long): Double {
        val s = stamp ?: return (written() - buffered - rate / 50).toDouble()
        return s.framePosition + (nanos - s.nanoTime) * rate / 1e9
    }
    private fun written(): Long = blocks.let { if (it == 0L) 0 else ends[((it - 1) % BLOCKS).toInt()] }
    /** Seconds from being written to being heard. */
    fun delay(nanos: Long): Double = ((written() - sounding(nanos)) / rate).coerceIn(0.0, 0.6)
    /** When what is written now will be heard. */
    fun heardAt(frame: Long): Long? = stamp?.let { it.nanoTime + ((frame - it.framePosition) * 1e9 / rate).toLong() }
    fun frames() = written()

    class Place(val frame: Double, val rate: Double)
    /** Where in the music is what is heard at this moment, if it was written after `since`. */
    fun heard(nanos: Long, since: Long): Place? {
        val now = sounding(nanos)
        val last = blocks - 1
        if (last < 0 || now < since) return null
        var i = last
        while (i > 0 && i > last - BLOCKS + 8 && ends[((i - 1) % BLOCKS).toInt()] > now) i--
        val k = (i % BLOCKS).toInt()
        val before = ((i - 1 + BLOCKS) % BLOCKS).toInt()
        if (places[k].isNaN()) return null
        if (i == 0L || i <= last - BLOCKS + 8 || places[before].isNaN()) return Place(places[k], rates[k])
        val part = ((now - ends[before]) / max(1L, ends[k] - ends[before])).coerceIn(0.0, 1.0)
        return Place(places[before] + (places[k] - places[before]) * part, rates[k])
    }

    private fun open(): AudioTrack {
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build()
        val least = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT)
        val track = AudioTrack.Builder().setAudioFormat(format).setTransferMode(AudioTrack.MODE_STREAM)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY).setBufferSizeInBytes(max(least, burst * 4 * 8)).build()
        track.setBufferSizeInFrames(burst * 2)
        return track
    }

    override fun run() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        var track: AudioTrack? = null
        try {
            val block = FloatArray(burst * 2)
            val stamps = arrayOf(AudioTimestamp(), AudioTimestamp())
            while (!over) {
                // Another way out, such as a headset that was just joined, may need a new one.
                val out = open()
                track = out
                out.play()
                blocks = 0
                stamp = null
                var total = 0L
                var late = 0
                buffered = out.bufferSizeInFrames
                about = "$rate Hz, bursts of $burst, buffer of $buffered of ${out.bufferCapacityInFrames}, ${if (out.performanceMode == AudioTrack.PERFORMANCE_MODE_LOW_LATENCY) "low latency" else "normal"}"
                while (!over) {
                    voice.render(block, burst)
                    val k = (blocks % BLOCKS).toInt()
                    total += burst
                    ends[k] = total; places[k] = if (voice.silent) Double.NaN else voice.position; rates[k] = voice.rate
                    blocks++
                    var done = 0
                    while (done < block.size) { val n = out.write(block, done, block.size - done, AudioTrack.WRITE_BLOCKING); if (n <= 0) break; done += n }
                    if (done < block.size) break
                    if (blocks < 40 || blocks % 16 == 0L) {
                        val next = if (stamp === stamps[0]) stamps[1] else stamps[0]
                        if (out.getTimestamp(next) && next.framePosition > 0) stamp = next
                        val count = out.underrunCount
                        if (count > late) { late = count; underruns++; buffered = out.setBufferSizeInFrames(min(out.bufferSizeInFrames + burst, burst * 8)) }
                    }
                }
                out.pause(); out.flush(); out.release()
                track = null
                if (!over) sleep(20)
            }
        } catch (_: Exception) { failed = true; try { track?.release() } catch (_: Exception) { } }
    }
    private companion object { const val BLOCKS = 1024 }
}

/**
 * The disc under a hand. The player goes on in silence meanwhile, so that everything that ends the music (a call, another
 * app, a headset that is pulled out) goes on being its business; when the hand lets go the disc speeds up again, the player is
 * brought to where the disc is, and takes over when both sound the same at the same moment. All of it on the main thread.
 */
@OptIn(UnstableApi::class)
class Deck(private val context: Context, private val player: ExoPlayer, private val ear: PlayerEar) {
    enum class State { OFF, WARM, WAITING, HELD, LOOSE, SEEKING, NUDGING, MIXING }
    /** `at` in seconds of the song, as it is heard; `rate` in music per second, signed. */
    class Report(val at: Double, val rate: Double, val held: Boolean, val on: Boolean)
    var listener: ((Report) -> Unit)? = null
    var state = State.OFF; private set
    /** Whether the disc makes the sound, and not the player. */
    val sounds get() = state >= State.HELD
    var output: DeckOutput? = null; private set

    private val main = Handler(Looper.getMainLooper())
    private var reader: SongReader? = null
    private var song: MediaItem.LocalConfiguration? = null
    private var first = 0.0
    private var wanted = false
    private var awake = true
    private var mine = false
    private var since = 0L
    private var brought = 0L
    /** Seconds the player takes from being told to go somewhere to being heard there: learnt as it goes. */
    private var lead = 0.25
    private var tries = 0
    private var late = 0.0
    /** From this one on, what the output writes is this time's. */
    private var opened = 0L
    private var last = DeckOutput.Place(0.0, 1.0)
    private val gaps = ArrayList<Double>()
    /** A moment of the player's clock, and the frame it is in the window. */
    private var likeness = 0.0
    private var match: Pair<Double, Double>? = null
    private val ticking = Runnable { tick() }

    init {
        player.addListener(object : Player.Listener {
            override fun onPlaybackSuppressionReasonChanged(reason: Int) { if (reason != Player.PLAYBACK_SUPPRESSION_REASON_NONE) end(true) }
            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) { if (!playWhenReady) end(true) else look() }
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (isPlaying) look() }
            override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) { if (!mine && reason == Player.DISCONTINUITY_REASON_SEEK) end(false) }
            override fun onMediaItemTransition(item: MediaItem?, reason: Int) { end(false); look() }
            override fun onPlayerError(error: PlaybackException) { end(false) }
            override fun onPlaybackStateChanged(now: Int) { if (now == Player.STATE_ENDED || now == Player.STATE_IDLE) end(false) }
        })
    }

    /** The disc can be reached: with the music around it at hand and a way out open, a grab is heard at once. */
    fun ready(on: Boolean) { wanted = on; look() }
    /** Nobody looks: the screen is off, or another app is in front. */
    fun away(gone: Boolean) { awake = !gone; if (gone) release(); look() }

    fun grab(): Boolean {
        if (state == State.HELD || state == State.WAITING) return true
        if (sounds) {
            if (state == State.MIXING) output!!.voice.fade(1f, 0.003)
            player.volume = 0f
            output!!.voice.grab()
            ear.stop()
            become(State.HELD)
            return true
        }
        if (!player.isPlaying || !open()) return false
        become(State.WAITING)
        return true
    }
    fun turn(by: Double, at: Double) { if (state == State.HELD) output!!.voice.turn(by, at) }
    fun release() {
        if (state == State.WAITING) { become(State.WARM); report(true); look() }
        if (state != State.HELD) return
        output!!.voice.release()
        tries = 0
        become(State.LOOSE)
    }
    fun close() { end(false); wanted = false; shut(); main.removeCallbacksAndMessages(null) }

    /** Seconds of the song that are heard now, while the disc sounds. */
    fun at(): Double? = if (!sounds) null else reader?.window?.let { (place().frame / it.rate - first).coerceAtLeast(0.0) }
    private fun place(): DeckOutput.Place { output!!.heard(System.nanoTime(), opened)?.let { last = it }; return last }

    private fun playing() = player.playWhenReady && player.playbackSuppressionReason == Player.PLAYBACK_SUPPRESSION_REASON_NONE && player.playbackState in listOf(Player.STATE_READY, Player.STATE_BUFFERING)
    private fun look() {
        if (sounds || state == State.WAITING) return
        if (wanted && awake && playing() && open()) { if (state == State.OFF) become(State.WARM) }
        else if (state != State.OFF) { become(State.OFF); main.postDelayed({ if (state == State.OFF) shut() }, 150) }
    }
    private fun open(): Boolean {
        val item = player.currentMediaItem ?: return false
        val now = item.localConfiguration ?: return false
        val clip = item.clippingConfiguration
        if (reader == null || reader!!.failed || song?.uri != now.uri || first != clip.startPositionMs / 1000.0) {
            reader?.close()
            song = now
            first = clip.startPositionMs / 1000.0
            val last = clip.endPositionMs.takeIf { it != C.TIME_END_OF_SOURCE }?.let { it / 1000.0 }
            reader = SongReader(context, now.uri, first, last, first + player.currentPosition / 1000.0).apply { start() }
        }
        if (output == null || output!!.failed) output = DeckOutput(context).apply { start() }
        return true
    }
    private fun shut() { reader?.close(); output?.close(); reader = null; output = null; song = null; ear.stop() }
    private fun become(now: State) {
        state = now
        since = System.nanoTime()
        main.removeCallbacks(ticking)
        if (now != State.OFF) main.post(ticking)
    }
    /** The hand is no longer there, whatever it was doing. `back`: the player stays where the disc was. */
    private fun end(back: Boolean) {
        if (!sounds && state != State.WAITING) return look()
        val at = at()
        output?.voice?.fade(0f, 0.012)
        ear.stop()
        become(State.WARM)
        if (at != null) {
            player.volume = 1f
            if (back) bring(at)
        }
        report(true)
        look()
    }
    private fun bring(at: Double) {
        mine = true
        player.seekTo((at * 1000).roundToLong().coerceAtLeast(0))
        mine = false
        brought = System.nanoTime()
    }
    private fun report(last: Boolean = false) {

        val at = at() ?: (player.currentPosition / 1000.0)
        listener?.invoke(Report(at, if (sounds) place().rate else 1.0, state == State.HELD || state == State.WAITING, !last))
    }

    private fun tick() {
        val now = System.nanoTime()
        val waited = (now - since) / 1e9
        val out = output ?: return
        val music = reader?.window
        if (sounds) at()?.let { reader!!.follow(first + it) } else reader?.follow(first + player.currentPosition / 1000.0)
        if (out.failed || (sounds && reader!!.failed)) return end(playing())
        when (state) {
            State.OFF -> return
            State.WARM -> if (reader?.failed == true) return
            State.WAITING -> takeOver(waited)
            State.HELD -> hold(now)
            State.LOOSE -> { hold(now); if (ending(music!!)) hurry() else if (waited > 0.05 && out.voice.steady) seek() }
            State.SEEKING -> {
                val gap = gap(waited)
                if (waited > 2.5 || ending(music!!)) hurry()
                else if (gap != null) {
                    if (abs(gap) > 0.03 && tries < 4) { lead = (lead - gap).coerceIn(0.02, 1.5); seek() }
                    else { out.voice.nudge(gap); become(State.NUDGING) }
                }
            }
            State.NUDGING -> if (ending(music!!) || waited > 6) mix() else if (waited > 0.05 && out.voice.steady) {
                val gap = gap(waited)
                if (gap != null) { if (abs(gap) > 0.002 && tries++ < 6) { out.voice.nudge(gap); become(State.NUDGING) } else mix() }
            }
            State.MIXING -> {
                // What the disc gives now is heard later, and the volume of the player changes at once.
                player.volume = ((waited - late) / MIX).coerceIn(0.0, 1.0).toFloat()
                if (player.volume == 1f && waited > MIX + late + 0.02) { become(State.WARM); report(true); return look() }
            }
        }
        if (state >= State.WAITING) report()
        main.removeCallbacks(ticking)
        main.postDelayed(ticking, when (state) { State.WARM -> 100L; State.HELD, State.LOOSE -> 16L; State.MIXING, State.WAITING -> 4L; else -> 20L })
    }

    private fun takeOver(waited: Double) {
        val out = output!!
        val music = reader!!.window
        val at = first + player.currentPosition / 1000.0
        if (reader!!.failed || waited > 3) { become(State.WARM); report(true); return look() }
        if (music == null || out.frames() == 0L || !reader!!.ready((at * music.rate).toLong())) return
        // It stops where it was heard: the player goes quiet, and the disc is still until it is turned.
        last = DeckOutput.Place(at * music.rate, 0.0)
        opened = out.frames() + 2 * out.burst
        out.voice.start(music, last.frame)
        player.volume = 0f
        become(State.HELD)
    }
    /** The player goes on in silence, and must not reach the end of the song meanwhile. */
    private fun hold(now: Long) {
        if (player.duration > 0 && player.duration - player.currentPosition < 3000 && now - brought > 1_000_000_000) bring(min(at()!!, max(0.0, player.duration / 1000.0 - 10)))
    }
    private fun ending(music: PcmWindow) = reader!!.left(place().frame.toLong()) < 1.2 * music.rate
    /** There is no time to do it well: the song is about to end. */
    private fun hurry() {
        val at = at()!!
        output!!.voice.fade(0f, 0.06)
        bring(at + 0.05)
        ear.stop()
        become(State.WARM)
        player.volume = 1f
        report(true)
        look()
    }
    private fun seek() {
        tries++
        gaps.clear()
        match = null
        ear.listen()
        bring(at()!! + lead)
        become(State.SEEKING)
    }
    private fun mix() { ear.stop(); late = output!!.delay(System.nanoTime()); output!!.voice.fade(0f, MIX); become(State.MIXING) }

    /** Seconds the player is ahead of the disc, as they are heard. Not known until it was looked at for a while. */
    private fun gap(waited: Double): Double? {
        val music = reader!!.window!!
        // At first Android does not know well what is being heard.
        if (state == State.SEEKING && (waited < 0.3 || !player.isPlaying)) return null
        val now = System.nanoTime()
        val heard = ear.heard(now) ?: return null
        if (match == null) {
            val piece = ear.piece() ?: return null
            // The player's clock starts anywhere: what it says it plays is near enough to look around it.
            val near = ((first + player.currentPosition / 1000.0 - (heard - piece.time) / 1e6) * music.rate).toLong()
            val doubt = (reader!!.doubt * 1.5 * music.rate).toInt()
            val from = near - doubt
            val found = if (piece.rate != music.rate || from < music.from || near + doubt + piece.mono.size > music.to) null else Alignment.find(piece.mono, music.mono(from, piece.mono.size + 2 * doubt))
            likeness = found?.likeness ?: 0.0
            match = piece.time to (if (found != null && found.likeness > 0.8) from + found.at.toDouble() else near.toDouble())
        }
        val (time, frame) = match!!
        gaps.add((frame - place().frame) / music.rate + (heard - time) / 1e6)
        if (gaps.size < 6) return null
        val middle = gaps.sorted().let { (it[2] + it[3]) / 2 }
        gaps.clear()
        if (BuildConfig.DEBUG) Log.d("Disc", "the player is ${"%.1f".format(middle * 1000)} ms ahead, found with ${"%.3f".format(likeness)}, asked ${"%.0f".format(lead * 1000)} ms before")
        return middle
    }
    private companion object { const val MIX = 0.04 }
}
