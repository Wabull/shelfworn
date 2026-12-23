package dev.shelfworn.android

import android.content.Context
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.Process
import java.io.Closeable
import java.io.FileNotFoundException
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/** One of Android's own decoders over a file, from wherever it is told, in 16-bit stereo. */
private class Decoder(context: Context, uri: Uri) : Closeable {
    private val extractor = MediaExtractor()
    private val codec: MediaCodec
    private val info = MediaCodec.BufferInfo()
    private var channels: Int
    private var encoding = AudioFormat.ENCODING_PCM_16BIT
    private var fed = false
    /** The next frames have the number their file gives them, and those after it follow. */
    private var lost = true
    var rate: Int; private set
    /** In a file with no table of its frames a place is only a guess, and may be off by this many seconds. */
    val doubt: Double
    var pcm = ShortArray(0); private set
    /** The first frame of `pcm`. */
    var at = 0L; private set
    /** The one that comes next. */
    var next = 0L; private set

    init {
        try {
            (context.contentResolver.openAssetFileDescriptor(uri, "r") ?: throw FileNotFoundException()).use(extractor::setDataSource)
            val track = (0 until extractor.trackCount).firstOrNull { extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true } ?: throw IOException("no sound in it")
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            val mime = format.getString(MediaFormat.KEY_MIME)!!
            doubt = if (mime == MediaFormat.MIMETYPE_AUDIO_MPEG) 0.5 else 0.08
            rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            codec = MediaCodec.createDecoderByType(mime)
            try { codec.configure(format, null, null, 0); codec.start() } catch (e: Exception) { codec.release(); throw e }
        } catch (e: Exception) { extractor.release(); throw e }
    }

    fun seek(frame: Long) {
        extractor.seekTo(max(0, frame * 1_000_000 / rate), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        codec.flush()
        fed = false
        lost = true
    }

    /** How many frames there are now in `pcm`; -1 at the end of the file. */
    fun read(): Int {
        while (true) {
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
                rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                encoding = if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
            }
            if (o < 0) { if (Thread.interrupted()) throw InterruptedException(); continue }
            val buffer = codec.getOutputBuffer(o)!!
            buffer.position(info.offset).limit(info.offset + info.size)
            val frames = take(buffer.slice().order(ByteOrder.nativeOrder()))
            val last = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            if (frames > 0) {
                if (lost) { next = (info.presentationTimeUs * rate / 1e6).roundToLong(); lost = false }
                at = next
                next += frames
            }
            codec.releaseOutputBuffer(o, false)
            if (frames > 0) return frames
            if (last) return -1
        }
    }
    private fun take(from: ByteBuffer): Int {
        val bytes = when (encoding) { AudioFormat.ENCODING_PCM_8BIT -> 1; AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3; AudioFormat.ENCODING_PCM_32BIT, AudioFormat.ENCODING_PCM_FLOAT -> 4; else -> 2 }
        val frames = from.remaining() / (bytes * channels)
        if (pcm.size < frames * 2) pcm = ShortArray(frames * 2)
        if (bytes == 2 && channels == 2) { from.asShortBuffer().get(pcm, 0, frames * 2); return frames }
        fun sample(i: Int): Int = when (encoding) {
            AudioFormat.ENCODING_PCM_8BIT -> ((from.get(i).toInt() and 0xff) - 128) shl 8
            AudioFormat.ENCODING_PCM_24BIT_PACKED -> from.getShort(i * 3 + 1).toInt()
            AudioFormat.ENCODING_PCM_32BIT -> from.getShort(i * 4 + 2).toInt()
            AudioFormat.ENCODING_PCM_FLOAT -> (from.getFloat(i * 4) * 32768).toInt().coerceIn(-32768, 32767)
            else -> from.getShort(i * 2).toInt()
        }
        for (i in 0 until frames) {
            if (channels <= 2) { pcm[i * 2] = sample(i * channels).toShort(); pcm[i * 2 + 1] = sample(i * channels + channels - 1).toShort(); continue }
            // Front, centre and the rest, as Android folds them; what is for the subwoofer is left out.
            var left = sample(i * channels) + 0.707 * sample(i * channels + 2)
            var right = sample(i * channels + 1) + 0.707 * sample(i * channels + 2)
            for (c in (if (channels >= 6) 4 else 3) until channels) if (c % 2 == 0) left += 0.707 * sample(i * channels + c) else right += 0.707 * sample(i * channels + c)
            pcm[i * 2] = left.toInt().coerceIn(-32768, 32767).toShort(); pcm[i * 2 + 1] = right.toInt().coerceIn(-32768, 32767).toShort()
        }
        return frames
    }
    fun recount(by: Long) { at += by; next += by }
    override fun close() { codec.release(); extractor.release() }
}

/**
 * Keeps the music around the disc decoded, both ways: what comes next follows on by itself, and what came before is read a
 * piece at a time and joined where the two sound the same. `first` and `last` are seconds of the file: a song may be a part of it.
 */
class SongReader(private val context: Context, private val uri: Uri, private val first: Double, private val last: Double?, start: Double) : Thread("disc reader") {
    /** Once it is known how it sounds. */
    @Volatile var window: PcmWindow? = null; private set
    @Volatile var failed = false; private set
    /** In seconds, for before there is a window; then in frames. */
    @Volatile private var asked = start
    @Volatile private var needle = Long.MIN_VALUE
    @Volatile private var over = false
    /** The end of the song, once it was reached. */
    @Volatile private var end = Long.MAX_VALUE
    @Volatile var doubt = 0.08; private set
    private var beginning = 0L

    /** Where the disc is, in seconds of the file. */
    fun follow(seconds: Double) { asked = seconds; window?.let { needle = (seconds * it.rate).toLong() } }
    fun close() { over = true; interrupt() }
    /** Whether it can be turned both ways from here, or as far as the song goes. */
    fun ready(frame: Long): Boolean {
        val music = window ?: return false
        val near = music.rate / 4
        return frame in music.from..music.to && (music.to - frame >= near || music.to >= end) && (frame - music.from >= near || music.from <= beginning)
    }

    /** Frames to the end of the song, as far as is known. */
    fun left(frame: Long) = end - frame

    override fun run() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        var ahead: Decoder? = null
        var behind: Decoder? = null
        try {
            ahead = Decoder(context, uri)
            doubt = ahead.doubt
            var music = open(ahead)
            while (!over) {
                val at = needle
                val left = at - music.from
                val right = min(music.to, end) - at
                val more = music.to < end
                val before = music.from > beginning
                // Elsewhere in the song: it starts again from there.
                if (left < -music.rate || right < -music.rate) { music = open(ahead); continue }
                val piece = min(3 * music.rate, music.size / 8)
                when {
                    more && right < music.rate -> forward(ahead, music)
                    before && left < 2 * music.rate -> { if (behind == null) behind = Decoder(context, uri); backward(behind, music, piece) }
                    more && right < min(6 * music.rate, music.size / 4) -> forward(ahead, music)
                    before && left < min(8 * music.rate, music.size / 2) -> { if (behind == null) behind = Decoder(context, uri); backward(behind, music, piece) }
                    else -> sleep(30)
                }
            }
        } catch (_: InterruptedException) {
        } catch (_: Exception) { failed = true
        } finally { ahead?.close(); behind?.close() }
    }

    private fun open(decoder: Decoder): PcmWindow {
        val at = max(first, asked - 0.5)
        end = Long.MAX_VALUE
        decoder.seek(((at - WARM) * decoder.rate).toLong())
        var frames = decoder.read()
        if (frames < 0) throw IOException("nothing there")
        val music = window ?: PcmWindow(decoder.rate)
        beginning = (first * music.rate).toLong()
        needle = (asked * music.rate).toLong()
        val from = max(beginning, (at * music.rate).toLong())
        while (frames >= 0 && decoder.next <= from) frames = decoder.read()
        if (frames < 0) throw IOException("nothing there")
        val skipped = max(0, from - decoder.at).toInt()
        if (decoder.at + skipped > from && from == beginning) beginning = decoder.at
        music.clear(decoder.at + skipped)
        window = music
        add(music, decoder.pcm, skipped, frames - skipped)
        return music
    }
    /** What was just decoded, up to the end of the song. */
    private fun add(music: PcmWindow, pcm: ShortArray, skipped: Int, frames: Int) {
        val stop = if (last == null) Long.MAX_VALUE else (last * music.rate).toLong()
        val count = min(frames.toLong(), stop - music.to).toInt()
        if (count > 0) music.append(pcm, skipped, count)
        if (music.to >= stop) end = music.to
    }
    private fun forward(decoder: Decoder, music: PcmWindow) {
        if (decoder.next != music.to) return join(decoder, music)
        val frames = decoder.read()
        if (frames < 0) end = music.to else add(music, decoder.pcm, 0, frames)
    }
    /** After a long way back, what was ahead is no longer there: it is read again, from where it was left. */
    private fun join(decoder: Decoder, music: PcmWindow) {
        val doubt = (doubt * music.rate).toInt()
        val base = music.to - 2 * doubt - LIKE
        val piece = piece(decoder, base, 3 * doubt + 2 * LIKE)
        val shift = shift(piece, base, music, music.to - LIKE - doubt, doubt)
        val skipped = (music.to - base + shift).toInt()
        val count = min(piece.size / 2L, decoder.next - base).toInt() - skipped
        // From here on its frames are counted as the window's.
        decoder.recount(-shift)
        add(music, piece, skipped, max(0, count))
        if (decoder.next > music.to && music.to >= decoder.at) add(music, decoder.pcm, (music.to - decoder.at).toInt(), (decoder.next - decoder.at).toInt() - (music.to - decoder.at).toInt())
        // At the end of the file, or of the song: there is no more to come.
        if (decoder.next != music.to) end = music.to
    }
    private fun backward(decoder: Decoder, music: PcmWindow, most: Int) {
        val doubt = (doubt * music.rate).toInt()
        val count = min(most.toLong(), music.from - beginning).toInt()
        val base = music.from - count - doubt
        val piece = piece(decoder, base, count + 3 * doubt + LIKE)
        val shift = shift(piece, base, music, music.from + doubt / 2, doubt)
        // Where the frame `music.from` is in the piece.
        val here = (music.from - base + shift).toInt()
        val some = min(count, here)
        if (some <= 0) { beginning = music.from; return }
        music.prepend(piece, here - some, some)
    }
    /** `count` frames from `base`, with silence where the file has none. */
    private fun piece(decoder: Decoder, base: Long, count: Int): ShortArray {
        val piece = ShortArray(count * 2)
        decoder.seek(base - (WARM * decoder.rate).toLong())
        while (!over) {
            val frames = decoder.read()
            if (frames < 0) break
            val from = max(base, decoder.at)
            val to = min(base + count, decoder.next)
            if (to > from) System.arraycopy(decoder.pcm, ((from - decoder.at) * 2).toInt(), piece, ((from - base) * 2).toInt(), ((to - from) * 2).toInt())
            if (decoder.next >= base + count) break
        }
        return piece
    }
    /** How many frames later the piece has what the window has at `at`. */
    private fun shift(piece: ShortArray, base: Long, music: PcmWindow, at: Long, doubt: Int): Long {
        val start = (at - base).toInt() - doubt
        if (at < music.from || at + LIKE > music.to || start < 0 || (start + LIKE + 2 * doubt) * 2 > piece.size) return 0
        val inside = FloatArray(LIKE + 2 * doubt) { (piece[(start + it) * 2] + piece[(start + it) * 2 + 1]) / 65536f }
        val found = Alignment.find(music.mono(at, LIKE), inside)
        return if (found.likeness > 0.8) (found.at - doubt).toLong() else 0
    }

    private companion object {
        /** Seconds a decoder needs before what it gives is right, when it starts in the middle. */
        const val WARM = 0.12
        const val LIKE = 4096
    }
}
