package dev.shelfworn.android

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import java.io.Closeable
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/** A song of the disc that plays: a file, or a part of one, from one second to another. */
data class Song(val uri: String, val first: Double = 0.0, val last: Double? = null)

/** Where [AlbumReader] gets the sound of a file, from wherever it asks, in 16-bit stereo. */
interface Source : Closeable {
    /** Frames each second of what it gives, once something was read. */
    val rate: Int
    /** Where a place in the file is only a guess, by how many seconds it may be off. */
    val doubt: Double
    /** Seconds the file says it lasts, or 0. */
    val seconds: Double
    val pcm: ShortArray
    /** The first frame of `pcm`, counted from the start of the file. */
    val at: Long
    /** The one that comes next. */
    val next: Long
    fun seek(frame: Long)
    /** How many frames there are now in `pcm`; -1 at the end of the file. */
    fun read(): Int
}

/** One of Android's own decoders over a file. `want`: how many frames each second it has to give, if not its own. */
class Decoder(context: Context, uri: Uri, private val want: Int?) : Source {
    private val extractor = MediaExtractor()
    private val codec: MediaCodec
    private val info = MediaCodec.BufferInfo()
    private var channels: Int
    private var encoding = AudioFormat.ENCODING_PCM_16BIT
    private var fed = false
    private var over = false
    private var sought = true
    /** The next frames have the number their file gives them, and those after it follow. */
    private var lost = true
    private var own: Int
    override val rate get() = want ?: own
    override val doubt: Double
    override val seconds: Double
    override var pcm = ShortArray(0); private set
    override var at = 0L; private set
    override var next = 0L; private set
    /** What the encoder put before the music and after it, which nobody is to hear: songs that follow one another would have a hole between them. */
    private val before: Int
    private val after: Int
    private var raw = ShortArray(0)
    private var kept = ShortArray(0)
    private var count = 0L
    private var other: Resampler? = null

    init {
        try {
            (context.contentResolver.openAssetFileDescriptor(uri, "r") ?: throw FileNotFoundException()).use(extractor::setDataSource)
            val track = (0 until extractor.trackCount).firstOrNull { extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true } ?: throw IOException("no sound in it")
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            val mime = format.getString(MediaFormat.KEY_MIME)!!
            fun number(key: String) = if (format.containsKey(key)) format.getInteger(key) else 0
            doubt = if (mime == MediaFormat.MIMETYPE_AUDIO_MPEG) 0.5 else 0.08
            seconds = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) / 1e6 else 0.0
            own = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            before = number("encoder-delay")
            after = number("encoder-padding")
            // Some decoders take it off themselves and some do not: here it is always done below.
            format.setInteger("encoder-delay", 0)
            format.setInteger("encoder-padding", 0)
            codec = MediaCodec.createDecoderByType(mime)
            try { codec.configure(format, null, null, 0); codec.start() } catch (e: Exception) { codec.release(); throw e }
        } catch (e: Exception) { extractor.release(); throw e }
    }

    override fun seek(frame: Long) {
        extractor.seekTo(max(0, frame * 1_000_000 / rate), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        codec.flush()
        fed = false
        over = false
        sought = true
        lost = true
    }

    override fun read(): Int {
        while (true) {
            val frames = decode()
            if (frames < 0) {
                val last = other?.end() ?: return -1
                other = null
                return if (last.isEmpty()) -1 else give(last, last.size / 2)
            }
            // The last ones are only given when more came after them.
            val all = if (after == 0) raw else kept.copyOf(kept.size + frames * 2).also { System.arraycopy(raw, 0, it, kept.size, frames * 2) }
            val begin = count - (if (after == 0) 0 else kept.size / 2)
            val here = if (after == 0) frames else max(0, all.size / 2 - after)
            if (after > 0) kept = all.copyOfRange(here * 2, all.size)
            count += frames
            val skipped = min(here.toLong(), max(0L, -begin)).toInt()
            if (here == skipped) continue
            val music = if (skipped == 0) all else all.copyOfRange(skipped * 2, here * 2)
            if (own == rate) { if (lost) { next = begin + skipped; lost = false }; return give(music, here - skipped) }
            val changed = (other ?: Resampler(own, rate, begin + skipped).also { other = it; lost = true }).give(music, here - skipped)
            if (changed.isEmpty()) continue
            if (lost) { next = other!!.first; lost = false }
            return give(changed, changed.size / 2)
        }
    }
    private fun give(sound: ShortArray, frames: Int): Int { pcm = sound; at = next; next += frames; return frames }

    /** What the decoder gives next, into `raw`; -1 at the end. */
    private fun decode(): Int {
        while (!over) {
            while (!fed) {
                val i = codec.dequeueInputBuffer(0)
                if (i < 0) break
                val n = extractor.readSampleData(codec.getInputBuffer(i)!!, 0)
                fed = n < 0
                if (fed) codec.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                else { codec.queueInputBuffer(i, 0, n, extractor.sampleTime, 0); extractor.advance() }
            }
            val o = codec.dequeueOutputBuffer(info, 5000)
            if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val format = codec.outputFormat
                own = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                encoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
            }
            if (o < 0) { if (Thread.interrupted()) throw InterruptedException(); continue }
            val buffer = codec.getOutputBuffer(o)!!
            buffer.position(info.offset).limit(info.offset + info.size)
            val frames = take(buffer.slice().order(ByteOrder.nativeOrder()))
            over = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            if (frames > 0 && sought) { count = (info.presentationTimeUs * own / 1e6).roundToLong() - before; kept = ShortArray(0); other = null; sought = false }
            codec.releaseOutputBuffer(o, false)
            if (frames > 0) return frames
        }
        return -1
    }
    private fun take(from: ByteBuffer): Int {
        val bytes = when (encoding) { AudioFormat.ENCODING_PCM_8BIT -> 1; AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3; AudioFormat.ENCODING_PCM_32BIT, AudioFormat.ENCODING_PCM_FLOAT -> 4; else -> 2 }
        val frames = from.remaining() / (bytes * channels)
        if (raw.size < frames * 2) raw = ShortArray(frames * 2)
        if (bytes == 2 && channels == 2) { from.asShortBuffer().get(raw, 0, frames * 2); return frames }
        fun sample(i: Int): Int = when (encoding) {
            AudioFormat.ENCODING_PCM_8BIT -> ((from.get(i).toInt() and 0xff) - 128) shl 8
            AudioFormat.ENCODING_PCM_24BIT_PACKED -> from.getShort(i * 3 + 1).toInt()
            AudioFormat.ENCODING_PCM_32BIT -> from.getShort(i * 4 + 2).toInt()
            AudioFormat.ENCODING_PCM_FLOAT -> (from.getFloat(i * 4) * 32768).toInt().coerceIn(-32768, 32767)
            else -> from.getShort(i * 2).toInt()
        }
        for (i in 0 until frames) {
            if (channels <= 2) { raw[i * 2] = sample(i * channels).toShort(); raw[i * 2 + 1] = sample(i * channels + channels - 1).toShort(); continue }
            // Front, centre and the rest, as Android folds them; what is for the subwoofer is left out.
            var left = sample(i * channels) + 0.707 * sample(i * channels + 2)
            var right = sample(i * channels + 1) + 0.707 * sample(i * channels + 2)
            for (c in (if (channels >= 6) 4 else 3) until channels) if (c % 2 == 0) left += 0.707 * sample(i * channels + c) else right += 0.707 * sample(i * channels + c)
            raw[i * 2] = left.toInt().coerceIn(-32768, 32767).toShort(); raw[i * 2 + 1] = right.toInt().coerceIn(-32768, 32767).toShort()
        }
        return frames
    }
    override fun close() { codec.release(); extractor.release() }
}

/** The same sound with another number of frames each second, for a song that has not the ones of its neighbours. */
class Resampler(from: Int, to: Int, private var at: Long) {
    private val step = from.toDouble() / to
    private val cut = min(1.0, 1 / step)
    private var held = ShortArray(0)
    private var next = if (at <= 0) 0L else ceil((at + Voice.RADIUS) / step).toLong()
    /** The number of the first frame it gives. */
    val first = next

    fun give(sound: ShortArray, frames: Int): ShortArray {
        held = held.copyOf(held.size + frames * 2).also { System.arraycopy(sound, 0, it, held.size, frames * 2) }
        return until(at + held.size / 2 - Voice.RADIUS)
    }
    /** Nothing comes after what it was given. */
    fun end(): ShortArray = until(at + held.size / 2)
    private fun until(stop: Long): ShortArray {
        val last = ceil(stop / step).toLong()
        if (last <= next) return ShortArray(0)
        val out = ShortArray(((last - next) * 2).toInt())
        for (i in 0 until out.size / 2) {
            val place = (next + i) * step
            val center = floor(place).toLong()
            var left = 0.0; var right = 0.0; var weights = 0.0
            for (frame in max(at, center - Voice.RADIUS + 1)..min(at + held.size / 2 - 1, center + Voice.RADIUS)) {
                val weight = Voice.sinc((place - frame) * cut) * Voice.sinc((place - frame) / Voice.RADIUS)
                val k = ((frame - at) * 2).toInt()
                left += weight * held[k]; right += weight * held[k + 1]; weights += weight
            }
            if (abs(weights) > 1e-6) { out[i * 2] = (left / weights).roundToLong().coerceIn(-32768, 32767).toInt().toShort(); out[i * 2 + 1] = (right / weights).roundToLong().coerceIn(-32768, 32767).toInt().toShort() }
        }
        next = last
        val gone = (floor(next * step).toLong() - Voice.RADIUS - at).coerceIn(0L, held.size / 2L).toInt()
        held = held.copyOfRange(gone * 2, held.size)
        at += gone
        return out
    }
}
