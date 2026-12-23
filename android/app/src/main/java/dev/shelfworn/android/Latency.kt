package dev.shelfworn.android

import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebView
import kotlin.math.max

/**
 * How long this phone takes from the finger to the sound: only in the app for testing, and only told to who asks. Turn the disc
 * for a while and then hold it still for three seconds.
 */
class Latency(private val tell: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    /** Milliseconds from the page's clock to the phone's, and how well that is known. */
    private var clock = 0.0
    private var doubt = Double.POSITIVE_INFINITY
    private val all = ArrayList<Double>()
    private val ways = ArrayList<Double>()
    private var out: DeckOutput? = null
    private val say = Runnable { say() }

    /** Asks the page what time it is, a few times: the quickest answer is the best. */
    fun compare(web: WebView, times: Int = 8) {
        val asked = System.nanoTime() / 1e6
        web.evaluateJavascript("performance.now()") {
            val now = System.nanoTime() / 1e6
            val page = it.toDoubleOrNull()
            if (page != null && now - asked < doubt) { doubt = now - asked; clock = (asked + now) / 2 - page }
            if (times > 1) main.postDelayed({ compare(web, times - 1) }, 40)
        }
    }
    fun grab() { all.clear(); ways.clear(); later() }
    fun release() { main.removeCallbacks(say) }
    /** `at`: when the finger was there, by the page's clock. What is written to Android from now on has it. */
    fun turn(at: Double, by: DeckOutput?) {
        later()
        if (by == null || doubt.isInfinite()) return
        out = by
        val heard = by.heardAt(by.frames()) ?: return
        ways.add(System.nanoTime() / 1e6 - at - clock)
        all.add(heard / 1e6 - at - clock)
    }
    private fun later() { main.removeCallbacks(say); main.postDelayed(say, 3000) }
    private fun say() {
        if (all.size < 20) return
        val text = "From the finger to the sound: ${middle(all)} ms, nine in ten under ${"%.0f".format(all.sorted()[all.size * 9 / 10])}. ${middle(ways)} ms of it to the app. ${out?.about}, ${out?.underruns} underruns. ${all.size} turns, give or take ${"%.1f".format(max(0.1, doubt / 2))} ms"
        Log.i("Disc", text)
        tell(text)
    }
    private fun middle(of: List<Double>) = "%.0f".format(of.sorted()[of.size / 2])
}
