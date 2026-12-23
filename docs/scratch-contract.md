# Scratch the disc on Windows

Run `node tools/scratch.mjs` from the project root with Chrome and the project dependencies installed.
A separate browser window opens with a generated album already playing. The demo creates its own artwork and music.
Close the window to end the server and remove the temporary WAV.

Hold the print on the spinning disc. Turn clockwise to play forward or counterclockwise to reverse.
One full turn on the outer face moves 1.8 seconds. Hold still to silence the music, then lift to let it return to normal speed.
The hub is guarded against accidental half turns. A quick stationary tap toggles playback.
Drag the case to rotate it, or use the progress ring just outside the disc to seek.

[Watch the automated hand with sound](scratch.mp4)

## Playback

The direct player exposes `grab()`, `turn(deltaSeconds, atMilliseconds)` and `release()`.
The stage projects the pointer onto the playing disc's plane, including the hinged tray of a double case.
The motion module unwraps the angle and supplies signed music seconds and the monotonic event timestamp.
`position()` reports track time in seconds, signed `rate` and whether the reel is `scratching`.
During scratching and release, the picture follows the distance travelled by the audio playhead.
AIMP and native Android playback use separate paths.

The reel keeps 20 seconds of history and the feeder's lookahead, plus one second for decoder bursts.
At 48 kHz with 12 seconds ahead the two rings use about 12 MiB. A new play or seek starts fresh history.
While held, the playhead stays inside the current track and the available PCM. Further movement into a boundary is discarded.
The audio thread interpolates the hand's travel, smooths it over 3 ms and fades to silence at rest.
On release the motor coasts, catches and lands on an integer sample. Ordinary playback copies the PCM directly across track boundaries.

The PC uses the angle, hub protection, rate limit and motor constants from the [motion module](../src/dj-feel.js).
The standalone demo simulates a 24 ms touch brake and estimates throw velocity from pointer events.
Here the reel fades a stationary grab over 3 ms and starts the motor from its actual signed sample rate.
That keeps the hand response independent of the screen's frame rate.

## Reproduce the checks

- `node --test test/reel.test.mjs test/scratch-sample.test.mjs` checks signed pitch, order, silence, sample jumps, release position, ring wrap, stale sessions, anti-aliasing and exact PCM. The benchmark runs the worklet callbacks in Node at 48 kHz stereo and prints CPU time for four seconds of scratching. It excludes Chrome, decoding and rendering.
- `node tools/listen.mjs` compares three made-up FLAC tracks with all 220,500 original frames in a muted browser and checks pause, seek, skip and error handling.
- `node tools/scratch.mjs --record` measures both latency hints, drives Chrome's mouse and checks travel, release, a reverse flick and case rotation. It overwrites `docs/scratch.mp4` with the rendered stage, a pointer marker and the player's audio. Both browser checks need FFmpeg.

At 48 kHz on the test PC, muted Chrome reported 20 ms base latency for `playback` and 10 ms for `interactive`.
Both reported zero output latency in the muted test. Physical speaker and device latency remain unmeasured.
The direct player uses `interactive` from the start to keep the same output and playhead throughout a grab.
