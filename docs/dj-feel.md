# DJ Disc — Feel & Look Rules

One page of concrete numbers and physical rules for scratching the spinning disc in Shelfworn, on PC (mouse) and Android (touch). Grounded in real direct-drive turntables (Technics SL-1200MK2 / MK7 manuals), DJ media-player jog wheels (Pioneer CDJ-2000NXS2 / CDJ-3000 Vinyl Mode manuals), and open-source vinyl emulation (Mixxx `scratchEnable`, Serato / Traktor slipmat physics).

---

## 1. Scale, Direction & Shared Contract

- **1 full turn (`2π rad`) = `1.8 s` of music** — exact `33⅓ RPM` (`60 / 33.333… = 1.8 s/rev`), matching both a 12″ LP and Pioneer CDJ Vinyl Mode frame search.
- **Nominal angular speed**: `ω₀ = 2π / 1.8 ≈ 3.4907 rad/s` (`rate = +1.0`).
- **Sign**: clockwise = positive (forward), counter-clockwise = negative (reverse). Matches Shelfworn’s `uSpin` shader and `roundDisc()` angle convention (`atan2(x, y)` from top, clockwise).
- **Contract to the audio engine** (signed music seconds):
  - `grab()` when a hand commits on the disc.
  - `turn(deltaSeconds, atMilliseconds)` on each hand/brake step, where `deltaSeconds = deltaAngle · (1.8 / 2π)`.
  - `release()` on lift or two-finger handoff.

---

## 2. Motion Rules (Real Decks → Numbers)

### Reference Benchmarks Studied
| Real deck | Measured / published behaviour | What we take from it |
| --- | --- | --- |
| **Technics SL-1200MK2 / MK7** | Cold motor start-up: `0.7 s` (`½` turn to `33⅓ RPM`, `1.5–1.8 kg·cm` torque). Once the heavy platter is already spinning under a felt slipmat, lifting a held record catches almost immediately (~`60–150 ms` depending on mat slickness). | Separate **already-spinning platter catch** (`τ = 75 ms`) from **high-slip coast** (`τ = 320 ms`): crisp cue drops without sluggish cold-motor drag. |
| **Pioneer CDJ-2000NXS2 / CDJ-3000** | Vinyl Mode: `33⅓ RPM` (`1.8 s/rev`); capacitive/pressure top plate brakes on touch (`Vinyl Speed Adjust TOUCH/BRAKE` & `RELEASE/START`); loose bearing yields smooth multi-second spinbacks; CDJ-3000 halved touch latency so scratching locks 1:1 without rubbery lag. | Immediate short touch-brake (`τ = 24 ms`), zero-lag 1:1 angle lock under the hand, and natural momentum coast on flicks and backspins. |
| **Mixxx / Serato / Traktor** | `33⅓ RPM` reference; low-latency 1:1 angle tracking with short velocity filtering (`alpha = 1/8` in Mixxx) so quantized mouse/touch samples don’t jitter pitch; smooth ramp on release instead of a hard step. | Zero position lag on the disc angle, short `18 ms` exponential velocity smoothing for speed readouts/visuals, and exact analytic release curves. |

### Concrete Rules & Constants (`src/dj-feel.js`)

| Behaviour | Rule & Curve | Concrete Numbers |
| --- | --- | --- |
| **Sticking to the hand** | Once grabbed and moved past the `0.006 rad` (`0.34°`) grab deadband, disc angle follows unwrapped hand angle **1:1 with zero spring lag**. Sub-`0.0035 rad` (`0.20°`) tremor while holding still is ignored so a parked finger sits cleanly at `0.00×`. | `GRAB_DEADBAND = 0.006 rad`<br>`JITTER_RAD = 0.0035 rad`<br>`TAU_VEL = 18 ms` (speed smoothing only, never angle) |
| **Slowing when touched (grab / brake)** | Placing a finger or mouse button down on a spinning disc without dragging engages a firm exponential vinyl brake: `ω(t) = ω · e^(−t / τ_brake)`. Feels like catching a spinning record on a felt slipmat rather than a digital mute click. | `TAU_BRAKE = 24 ms`<br>`5%` speed in `72 ms`; clamps to `0` at `< 0.03 rad/s` (`~4.8°` total slip) |
| **Spin-up on release (still hold → 1×)** | Lifting from standstill (`ω_rel = 0`) accelerates along an exact analytic exponential `ω(t) = ω₀ + (ω_rel − ω₀) · e^(−t / τ_up)` inside the platter catch band `rate ∈ [−0.25, +1.6]`. | `TAU_UP = 75 ms`<br>`63%` in `75 ms`, `90%` in `173 ms`, `98%` in `293 ms` (`15°` total glide) |
| **Flick and let go** | Release velocity is computed from a `45 ms` rolling sample window (clamped to `±8×` = `±27.9 rad/s`). If the hand paused before lifting, flick tapers linearly from `1 → 0` across `20–50 ms` idle so a stop-and-lift never triggers an accidental throw. | `VEL_WINDOW_MS = 45 ms`<br>`RELEASE_STILL_MS = 50 ms`<br>`MAX_RATE = ±8×` |
| **Small & strong backspin / forward throw** | Two-regime Stribeck slipmat model solved **piecewise-analytically** (exact zero-error split at the catch boundary): outside `[−0.25×, +1.6×]` the disc coasts with low slip friction `τ_coast = 320 ms`, then locks into platter catch `τ_up = 75 ms`. When paused (`target = 0`), free-spins to a stop with `τ_coast = 320 ms`. | `TAU_COAST = 320 ms`<br>Small backspin (`−2.5×`): `~346 ms` reverse (`~0.42 s` music / `84°`), then `+1×` in `~220 ms`.<br>Hard backspin (`−6×`): `~568 ms` reverse (`~1.34 s` / `268°`). |
| **Edge vs. near the centre** | Normalized disc radius `r ∈ [0, 1]` (`R = 5.65 cm` in Shelfworn):<br>• **Outer face (`0.36 R – 1.00 R`)**: 1:1 geometric angle (`atan2`), highest leverage near the rim (`1 cm` travel ≈ `10.6°` ≈ `53 ms` of music). Pointer capture holds even if a big flick sweeps past `1.0 R`.<br>• **Inner ring (`0.16 R – 0.36 R`)**: smoothstep radial gain `0.35 → 1.0` plus step clamp — reproduces lower leverage near the hub and prevents `atan2` jitter spikes.<br>• **Spindle hole (`r < 0.16 R`)**: rejects initial grab; drifting across centre mid-drag smoothly attenuates to `0` at `r ≤ 0.06 R` so crossing the hub never causes a `180°` flip. | `HUB_RADIUS = 0.16`<br>`INNER_RADIUS = 0.36`<br>`CENTRE_SHIELD = 0.06` |
| **Two fingers** | Shelfworn already reserves two fingers for pinch-to-zoom & pan (`SECOND_FINGER_GRACE = 120 ms`).<br>• **2nd finger arrives mid-scratch**: immediately cancels the scratch with **no flick** (`release({ flick: false })`), letting the disc glide smoothly back to `1×`, and hands off to pinch/pan.<br>• **After pinch**: ignores disc grab until all fingers lift (`afterPinch` guard).<br>• **Outside the disc**: single-finger drag orbits the jewel case exactly as today. | Zero mode switches; single finger on disc = scratch, single finger off disc = orbit case, two fingers anywhere = zoom/pan. |

All time evolution (`brake`, `coast`, `catch`, `case spring`) uses closed-form exponentials, so stepping at **30 Hz, 60 Hz, 90 Hz, 120 Hz, 144 Hz, or variable `dt`** produces identical angles and speeds.

---

## 3. What the Eye & Hand Get (Subtle, Cheap on a Phone)

**No HUD, no waveforms, no DJ buttons, no RPM readouts.** The spinning disc inside its open jewel case is the sole protagonist.

1. **Shine following real speed**: In the disc shader (`SOLID.print` / `SOLID.mirror`), specular panel reflection and CD diffraction grating shift subtly with signed speed `shine = tanh(rate / 3.5)` (2–3 ALU ops, zero extra passes). Braking settles the glint; reversing flips its subtle lean; fast flicks sweep the sheen alive.
2. **Slight rotational blur when fast**: Completely off at normal playback (`|rate| ≤ 1.8×`) so cover art and rim lettering stay razor-sharp. Smoothsteps `0 → 1` across `|rate| ∈ [1.8×, 6.5×]`, driving a cheap **5-tap azimuthal average** up to `±0.14 rad` (`±8°`) inside the disc fragment shader — zero extra render targets or post-processing passes.
3. **Case giving a hair under the finger**: Pressing the disc at normalized `(px, py)` gently tilts the open jewel case away from the finger (`max 1.2° = 0.021 rad`) and sinks it `0.4 mm` (`0.04 cm` in model space) on an exact critically-damped spring (`rate = 14 s⁻¹` on press, `9 s⁻¹` on release). Subtle enough never to fight a scratch; tangible enough to feel plastic resting in a hand.
4. **Short haptic ticks on Android**:
   - **Catch tick (`6 ms`)** on grabbing a moving disc (`|rate| > 0.15`).
   - **Reversal tick (`8 ms`)** whenever an active drag reverses direction after moving at least `0.04 rad` (`2.3°`), gated by a `55 ms` minimum refractory interval so fast scribbles feel like crisp mechanical detents instead of a buzz, and muted automatically when `prefers-reduced-motion` is set.
   - Uses `navigator.vibrate(ms)` (or Android `HapticFeedbackConstants.CLOCK_TICK` on native bridges).

### How a Person Discovers It Without a Manual
1. **Living motion**: Opening a playing case reveals the disc visibly turning (`1.8 s/turn`) with light glinting across the lacquer — an obviously live physical object.
2. **Desktop hover cue**: Hovering the open spinning disc changes the cursor to `grab` (`grabbing` on press) — zero words, standard tactile affordance.
3. **First-touch catch**: Touching or clicking the spinning disc immediately brakes it smoothly (`~72 ms`), dips the jewel case `~1°` under the finger, and fires a `6 ms` haptic tap on Android. Even a curious tap *feels* the disc catch; lifting right away resumes cleanly (or acts as a normal tap within `12 px`), while moving a millimetre pulls the disc right under the fingertip.

---

## 4. What We Leave Out

- **No DJ chrome**: No crossfader, cue/hot-cue buttons, pitch slider, sync, BPM readout, waveform bar, or scratch-mode toggle. Shelfworn is a physical CD shelf, not a club deck.
- **No separate CDJ outer-rim pitch-bend zone**: A hidden dual-zone rim (stop on top, nudge on side) causes frustrating mis-touches on a `360 dp` phone screen. One uniform vinyl-grab face with natural geometric leverage (full at rim, damped near hub) is immediately legible.
- **No torque / tension / brake settings**: One tuned slipmat feel beats a configuration panel.
- **No full-screen motion blur or extra framebuffers**: Expensive on low-end Android GPUs and smears the jewel case edges; local 5-tap azimuthal blur inside the disc shader costs almost nothing.
- **No continuous haptic rumble while dragging**: Cheap phone vibration motors buzz noisily when driven continuously; short `6–8 ms` ticks on catch and reversal feel crisp and mechanical.
- **No multi-finger platter tricks**: Two fingers belong unambiguously to Shelfworn’s pinch-to-zoom and pan.
- **No synthetic vinyl crackle or turntable woodwork**: It is a CD inside its own jewel case.

---

## 5. Try It Standalone

- Interactive prototype (mouse & touch, made-up disc, zero HUD): `node tools/dj-feel.mjs` (opens `tools/dj-feel.html` on localhost).
- Recorded walkthrough (grab/brake, baby scratch, small & strong backspin, forward flick, off-disc case orbit): [`tools/dj-feel-demo.mp4`](../tools/dj-feel-demo.mp4) (reproducible via `node tools/dj-feel.mjs --record`).
