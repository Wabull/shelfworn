package dev.shelfworn.android

import android.Manifest
import android.app.Instrumentation
import android.content.ComponentName
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.webkit.WebView
import androidx.media3.common.MediaItem
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/** The disc under a hand, with the phone's own decoders and its own sound. The songs are made up: see [Tones]. */
@RunWith(AndroidJUnit4::class)
class DiscTest {
    private val instrumentation: Instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val formats = listOf("mp3", "m4a", "ogg", "opus", "flac", "wav")
    private lateinit var controller: MediaController
    private val deck get() = PlaybackService.deck!!

    private fun <T> main(block: () -> T): T { var result: Result<T>? = null; instrumentation.runOnMainSync { result = runCatching(block) }; return result!!.getOrThrow() }
    private fun waitUntil(what: String, seconds: Int = 15, condition: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + seconds * 1000
        while (SystemClock.elapsedRealtime() < deadline) { if (condition()) return; Thread.sleep(10) }
        fail("Timed out: $what")
    }
    private fun song(format: String): Uri {
        val file = File(context.cacheDir, "tones.$format")
        if (!file.exists()) instrumentation.context.assets.open("tones.$format").use { from -> file.outputStream().use { from.copyTo(it) } }
        return Uri.fromFile(file)
    }
    /** For a person to read afterwards, and to listen to. */
    private fun keep(name: String, bytes: ByteArray) { InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")?.let { File(it, name).writeBytes(bytes) } }
    private fun say(text: String) {
        Log.i("Disc", text)
        InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")?.let { File(it, "disc.txt").appendText("$text\n") }
    }

    @Before fun connect() {
        controller = MediaController.Builder(context, SessionToken(context, ComponentName(context, PlaybackService::class.java))).buildAsync().get(15, TimeUnit.SECONDS)
        main { deck.away(false) }
    }
    @After fun leave() {
        main { deck.ready(false); controller.stop(); controller.clearMediaItems(); controller.release() }
        UiDevice.getInstance(instrumentation).wakeUp()
    }
    private fun play(uri: Uri, at: Long = 0) {
        main { controller.setMediaItem(MediaItem.fromUri(uri), at); controller.prepare(); controller.play() }
        waitUntil("it plays") { main { controller.isPlaying && controller.currentPosition > at + 300 } }
    }
    private fun place() = main { deck.at() ?: (controller.currentPosition / 1000.0) }

    @Test fun everyFormatSoundsAsTheHandTurnsIt() {
        for (format in formats) {
            // From the middle, and back over what is read in pieces: the joins must not be heard.
            val reader = SongReader(context, song(format), 0.0, null, 15.0).apply { start() }
            try {
                waitUntil("$format is read") { reader.failed || reader.window?.let { reader.ready(15L * it.rate) } == true }
                assertFalse("$format could not be read", reader.failed)
                val music = reader.window!!
                val bench = Bench(Voice(48000))
                fun keepUp() { reader.follow(bench.voice.position / music.rate); waitUntil("$format is at hand") { reader.failed || bench.voice.position.toLong().let { p -> p - music.from > music.rate || music.from == 0L } && bench.voice.position.toLong().let { p -> music.to - p > music.rate || reader.left(p) < 2 * music.rate } } }
                bench.voice.start(music, 15.0 * music.rate)
                bench.wait(0.0)
                for (speed in listOf(1.0, 2.0, 0.5, 0.0, -1.0, -4.0)) {
                    keepUp()
                    bench.hand(0.3) { speed }
                    val from = bench.frames()
                    val began = bench.voice.position
                    repeat(if (speed == -4.0) 5 else 2) { keepUp(); bench.hand(0.5) { speed } }
                    val left = bench.side(0, from)
                    val right = bench.side(1, from)
                    val went = (bench.voice.position - began) / music.rate
                    if (speed == 0.0) { assertTrue("$format is still", Tones.loudness(left) < 1e-4); assertEquals(0.0, went, 0.001); continue }
                    assertEquals("$format, pitch at $speed", Tones.NOTE * abs(speed), Tones.pitch(left, 48000), 6 * abs(speed))
                    val part = left.size / 4
                    val first = Tones.place(left.copyOf(part), right.copyOf(part), 48000)
                    val last = Tones.place(left.copyOfRange(3 * part, 4 * part), right.copyOfRange(3 * part, 4 * part), 48000)
                    assertEquals("$format, order at $speed", went * 3 / 4, last - first, 0.05 * abs(speed) + 0.02)
                    val click = maxOf(Tones.click(left), Tones.click(right))
                    say("$format at $speed: ${"%.1f".format(Tones.pitch(left, 48000))} Hz, from ${"%.2f".format(first)} to ${"%.2f".format(last)} s, worst click ${"%.4f".format(click)}")
                    assertTrue("$format clicks at $speed: $click", click < 0.06)
                }
            } finally { reader.close() }
        }
    }

    /** What the whole phone sounds like, with the player and the disc in it: only the shell may listen to that. */
    private inner class Ear : Thread("ear") {
        private val rate = 48000
        private val sound = ArrayList<FloatArray>()
        @Volatile private var over = false
        private val record: AudioRecord
        init {
            instrumentation.uiAutomation.adoptShellPermissionIdentity(Manifest.permission.RECORD_AUDIO, "android.permission.CAPTURE_AUDIO_OUTPUT")
            val least = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)
            @Suppress("MissingPermission")
            record = AudioRecord(MediaRecorder.AudioSource.REMOTE_SUBMIX, rate, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, rate * 4))
            assertEquals("the phone lets it listen", AudioRecord.STATE_INITIALIZED, record.state)
            record.startRecording()
            // Only for that: with it Android does not let the player be heard.
            instrumentation.uiAutomation.dropShellPermissionIdentity()
            start()
        }
        override fun run() {
            val some = ShortArray(960)
            while (!over) { val n = record.read(some, 0, some.size); if (n > 0) synchronized(sound) { sound.add(FloatArray(n) { some[it] / 32768f }) } }
        }
        fun heard() = synchronized(sound) { sound.sumOf { it.size } } / 2
        fun end(): FloatArray { over = true; join(); record.stop(); record.release(); val all = FloatArray(heard() * 2); var at = 0; for (s in sound) { s.copyInto(all, at); at += s.size }; return all }
    }
    private fun wav(both: FloatArray): ByteArray {
        val b = ByteBuffer.allocate(44 + both.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        b.put("RIFF".toByteArray()).putInt(36 + both.size * 2).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(2).putInt(48000).putInt(192000).putShort(4).putShort(16).put("data".toByteArray()).putInt(both.size * 2)
        for (x in both) b.putShort((x * 32767).toInt().coerceIn(-32768, 32767).toShort())
        return b.array()
    }
    /** As a page would, from the thread of the page. */
    private fun hand(seconds: Double, speed: (Double) -> Double): Double {
        val start = SystemClock.uptimeMillis()
        var said = start
        var by = 0.0
        while (said - start < seconds * 1000) {
            Thread.sleep(8)
            val now = SystemClock.uptimeMillis()
            val some = speed((now - start) / 1000.0) * (now - said) / 1000
            by += some
            main { deck.turn(some, now.toDouble()) }
            said = now
        }
        return by
    }
    private fun warm() {
        main { deck.ready(true) }
        waitUntil("the disc is ready") { deck.output?.let { it.frames() > it.rate / 2 } == true }
    }

    @Test fun takesTheMusicAndGivesItBackWithNoGapAndNoClick() {
        val problems = ArrayList<String>()
        for (format in listOf("flac", "mp3", "m4a", "opus")) {
            // The machine these tests run on has moments of its own: what is wrong with the disc is wrong each time.
            var wrong = emptyList<String>()
            for (n in 1..3) { wrong = once(format, n); if (wrong.isEmpty()) break }
            if (wrong.isNotEmpty()) problems.add("$format: $wrong")
        }
        assertTrue(problems.joinToString("\n"), problems.isEmpty())
    }
    private fun once(format: String, n: Int): List<String> {
        val wrong = ArrayList<String>()
        val ear = Ear()
        val sound: FloatArray
        val grabbed: Int
        val dropped: Int
        val back: Int
        try {
            play(song(format), 5000)
            warm()
            Thread.sleep(700)
            grabbed = ear.heard()
            assertTrue(main { deck.grab() })
            waitUntil("the disc is held") { deck.state == Deck.State.HELD }
            Thread.sleep(200)
            hand(1.2) { t -> 2 * sin(2 * PI * 2.5 * t) }
            Thread.sleep(150)
            dropped = ear.heard()
            main { deck.release() }
            waitUntil("the player has it back") { deck.state == Deck.State.WARM }
            back = ear.heard()
            Thread.sleep(900)
        } finally { sound = ear.end(); main { controller.pause(); deck.ready(false) } }
        keep("disc-$format-$n.wav", wav(sound))
        val left = Tones.side(sound, 0)
        val right = Tones.side(sound, 1)
        // What is recorded comes a little after it is asked for: from well before the grab to well after the end.
        val click = maxOf(Tones.click(left, grabbed - 9600, left.size - 4800), Tones.click(right, grabbed - 9600, right.size - 4800))
        if (click > 0.12) wrong.add("click of $click")
        // From when the disc is back at speed, never a hole.
        var least = 1.0
        for (at in dropped + 28800 until left.size - 9600 step 480) least = minOf(least, Tones.loudness(left, at, at + 480) / (Tones.LOUD * 0.7071))
        if (least < 0.6) wrong.add("falls to $least")
        // The song goes on as if nothing had changed hands: the same place, before and after.
        fun at(frame: Int) = Tones.place(left.copyOfRange(frame, frame + 9600), right.copyOfRange(frame, frame + 9600), 48000)
        val before = back - 24000
        val after = left.size - 19200
        val jump = at(after) - at(before) - (after - before) / 48000.0
        if (abs(jump) > 0.03) wrong.add("jumps $jump s")
        say("$format, take $n: worst click ${"%.4f".format(click)}, least loud ${"%.2f".format(least)}, jump of ${"%.1f".format(jump * 1000)} ms, back in ${"%.2f".format((back - dropped) / 48000.0)} s, ${deck.output?.underruns ?: "?"} underruns ${if (wrong.isEmpty()) "" else "WRONG $wrong"}")
        return wrong
    }

    @Test fun keepsThePlaceWhereTheHandLeftIt() {
        play(song("flac"), 8000)
        warm()
        assertTrue(main { deck.grab() })
        waitUntil("the disc is held") { deck.state == Deck.State.HELD }
        Thread.sleep(300)
        val before = place()
        val by = hand(1.0) { -3.0 }
        Thread.sleep(400)
        val left = place()
        assertEquals("the disc went where the hand took it", before + by, left, 0.03)
        Thread.sleep(500)
        assertEquals("and stays under it", left, place(), 0.002)
        val from = SystemClock.elapsedRealtime()
        // What is still on its way out is heard first.
        val queue = deck.output!!.delay(System.nanoTime())
        main { deck.release() }
        waitUntil("the player has it back") { deck.state == Deck.State.WARM }
        Thread.sleep(300)
        val passed = (SystemClock.elapsedRealtime() - from) / 1000.0
        // Speeding up costs it as long as the motor takes.
        assertEquals("the song goes on from there", left + passed - queue - Voice.CATCH, place(), 0.12)
        assertTrue(main { controller.isPlaying })
        assertEquals(1f, main { controller.volume }, 0f)
    }

    @Test fun canBeTakenAgainBeforeItIsBack() {
        play(song("flac"), 8000)
        warm()
        repeat(12) { n ->
            assertTrue(main { deck.grab() })
            waitUntil("the disc is held") { deck.state == Deck.State.HELD }
            hand(0.1) { if (n % 2 == 0) 2.0 else -2.0 }
            main { deck.release() }
            Thread.sleep(n * 150L)
        }
        waitUntil("the player has it back") { deck.state == Deck.State.WARM }
        assertEquals(1f, main { controller.volume }, 0f)
        assertTrue(main { controller.isPlaying })
    }

    @Test fun whateverEndsTheMusicEndsTheDisc() {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val device = UiDevice.getInstance(instrumentation)
        fun held(): Double {
            play(song("flac"), 8000)
            warm()
            assertTrue(main { deck.grab() })
            waitUntil("the disc is held") { deck.state == Deck.State.HELD }
            hand(0.3) { -2.0 }
            Thread.sleep(200)
            return place()
        }
        // A call: another one wants to be heard for a while. It goes on after it, from where the disc was.
        for (kind in listOf(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT, AudioManager.AUDIOFOCUS_GAIN)) {
            val left = held()
            val focus = AudioFocusRequest.Builder(kind).setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).build())
                .setOnAudioFocusChangeListener({ }, Handler(Looper.getMainLooper())).build()
            assertEquals(AudioManager.AUDIOFOCUS_REQUEST_GRANTED, audio.requestAudioFocus(focus))
            waitUntil("the disc is let go") { !deck.sounds }
            waitUntil("nothing sounds") { main { !controller.isPlaying } && deck.output == null }
            assertEquals("the place", left, place(), 0.05)
            assertEquals(1f, main { controller.volume }, 0f)
            assertFalse("a hand takes nothing that does not play", main { deck.grab() })
            audio.abandonAudioFocusRequest(focus)
            if (kind == AudioManager.AUDIOFOCUS_GAIN_TRANSIENT) waitUntil("it goes on after the call") { main { controller.isPlaying } }
        }
        // The player's own button, as on a headset.
        val left = held()
        main { controller.pause() }
        waitUntil("the disc is let go") { !deck.sounds }
        assertEquals("the place", left, place(), 0.05)
        // Another place, asked for from outside: that one counts.
        held()
        main { controller.seekTo(20000) }
        waitUntil("the disc is let go") { !deck.sounds }
        waitUntil("it plays there") { main { controller.isPlaying && controller.currentPosition in 20100..22000 } }
        // The screen: the music goes on, with nobody's hand on it.
        val there = held()
        device.sleep()
        waitUntil("the player has it back") { !deck.sounds }
        waitUntil("and the disc is put away") { deck.output == null }
        assertTrue(main { controller.isPlaying })
        assertTrue(place() > there)
        assertEquals(1f, main { controller.volume }, 0f)
    }

    @Test fun aPartOfAFileEndsWhereItEnds() {
        val clip = MediaItem.ClippingConfiguration.Builder().setStartPositionMs(10000).setEndPositionMs(18000).build()
        main { controller.setMediaItem(MediaItem.Builder().setUri(song("flac")).setClippingConfiguration(clip).build(), 500); controller.prepare(); controller.play() }
        waitUntil("it plays") { main { controller.isPlaying } }
        warm()
        assertTrue(main { deck.grab() })
        waitUntil("the disc is held") { deck.state == Deck.State.HELD }
        hand(1.0) { -4.0 }
        Thread.sleep(300)
        assertEquals("the start of the song is the end of the way back", 0.0, place(), 0.05)
        val by = hand(1.5) { 6.0 }
        assertTrue(by > 8)
        Thread.sleep(700)
        assertEquals("and its end that of the way on", 8.0, place(), 0.05)
        main { deck.release() }
        waitUntil("the song ends") { main { !controller.isPlaying } }
        assertFalse(deck.sounds)
    }

    @Test fun howLongAHandWaitsToBeHeard() {
        play(song("flac"), 5000)
        var began = System.nanoTime()
        assertTrue(main { deck.grab() })
        waitUntil("the disc is held") { deck.state == Deck.State.HELD }
        say("cold grab: ${(System.nanoTime() - began) / 1_000_000} ms until the disc has it")
        main { deck.release() }
        waitUntil("the player has it back") { !deck.sounds }
        warm()
        began = System.nanoTime()
        main { deck.grab() }
        waitUntil("the disc is held") { deck.state == Deck.State.HELD }
        say("warm grab: ${(System.nanoTime() - began) / 1_000_000} ms until the disc has it")
        Thread.sleep(300)
        val out = deck.output!!
        val waits = ArrayList<Double>()
        repeat(40) { n ->
            val asked = System.nanoTime()
            main { deck.turn(if (n % 2 == 0) 0.05 else -0.05, asked / 1e6) }
            // The first block that is worked out from here on has it.
            val from = out.frames()
            waitUntil("it is written") { out.frames() > from }
            waits.add((out.heardAt(from + out.burst)!! - asked) / 1e6)
            Thread.sleep(60)
        }
        waits.sort()
        say("turn to sound: half under ${"%.0f".format(waits[20])} ms, nine in ten under ${"%.0f".format(waits[36])} ms, and ${"%.0f".format(out.delay(System.nanoTime()) * 1000)} ms of it in Android's own queue; ${out.about}; ${out.underruns} underruns")
        assertTrue("turns are not heard in time: $waits", waits[20] in 0.0..250.0)
    }

    @Test fun thePageReachesIt() {
        play(song("flac"), 5000)
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            var web: WebView? = null
            scenario.onActivity { web = it.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0) as WebView }
            fun js(script: String): String {
                val latch = CountDownLatch(1); var result = ""
                main { web!!.evaluateJavascript(script) { result = it; latch.countDown() } }
                assertTrue(latch.await(10, TimeUnit.SECONDS)); return result
            }
            waitUntil("the page is there", 30) { js("typeof android === 'object' && typeof android.onmessage === 'function'") == "true" }
            js("""window.__s = []; window.__a = new Map(); window.__old = android.onmessage; android.onmessage = (m) => { const d = JSON.parse(m.data); if (d.event === 'scratch') __s.push(d); else if (__a.has(d.id)) __a.get(d.id)(d); else __old(m) }
                window.__n = 500000; window.__ask = (what) => new Promise((ok) => { const id = ++__n; __a.set(id, ok); android.postMessage(JSON.stringify({ ...what, id })) }); true""")
            js("(async () => { window.__bad = await __ask({ do: 'turn', by: 'x', at: 0 }); window.__took = (await __ask({ do: 'ready', on: true }), await new Promise((ok) => setTimeout(ok, 1500)), await __ask({ do: 'grab' })) })(); true")
            waitUntil("the page takes it") { js("!!window.__took && 'ok' in __took") == "true" }
            assertEquals("\"bad\"", js("__bad.error"))
            waitUntil("the disc is held") { deck.state == Deck.State.HELD }
            js("""(async () => { const times = []; for (let i = 0; i < 100; i++) { const t = performance.now(); await __ask({ do: 'turn', by: -0.01, at: t }); times.push(performance.now() - t); await new Promise((ok) => setTimeout(ok, 8)) }
                times.sort((a, b) => a - b); window.__times = [times[50], times[90]]; await __ask({ do: 'release' }) })(); true""")
            waitUntil("the page hears that it is over", 30) { js("window.__times && __s.length > 0 && !__s.at(-1).on") == "true" }
            assertEquals("true", js("__s.some((s) => s.held && s.rate < -0.2) && __s.some((s) => !s.held && s.on && s.rate > 0.9)"))
            say("from the page and back: half under ${js("__times[0].toFixed(1)")} ms, nine in ten under ${js("__times[1].toFixed(1)")} ms")
        }
    }
}
