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
`tapeAt` measures seconds from the start of the selected song, so earlier songs have negative positions.
The picture follows this clock through changes of title, lyrics and Media Session metadata.
A jump or seek changes `session`. Pausing suspends the audio context and keeps the decoded window.
AIMP and native Android playback use separate paths.

On play, seek or skip the feeder starts with the requested sound and fills both sides of the needle.
It aims for 20 seconds behind and 12 ahead on PC, with room for a two-second block on each side.
The same rings wrap in either direction. Only the first and last samples of the album are fixed limits.
If the decoder falls behind, the reel brakes and fades at the last available sample. Extra travel is discarded.
The next turn can use the fresh samples as soon as they arrive.
The audio thread interpolates the hand's travel, smooths it over 3 ms and fades to silence at rest.
On release the motor coasts, catches and lands on an integer sample. Ordinary playback copies the PCM directly across track boundaries.

The forward decoder stays open between blocks. To refill backwards the feeder seeks before each block,
decodes forwards and discards preroll up to the exact sample. FLAC uses the frame locator and header CRC.
MP3 uses real packet offsets every 128 frames, with up to 24 frames of priming and the file's delay and padding.
The index thins out at 8,192 entries and the feeder caches three nearby readers.
For a sample-rate change ordinary playback switches to the track's native clock. Scratching keeps one clock
and resamples different-rate neighbours with overlapping filter inputs aligned to each song's start.

The PC uses the angle, hub protection, rate limit and motor constants from the [motion module](../src/dj-feel.js).
The standalone demo simulates a 24 ms touch brake and estimates throw velocity from pointer events.
Here the reel fades a stationary grab over 3 ms and starts the motor from its actual signed sample rate.
That keeps the hand response independent of the screen's frame rate.

## Reproduce the checks

- `node --test test/reel.test.mjs test/scratch-sample.test.mjs` checks signed pitch, order, silence, sample jumps, release position, ring wrap, stale sessions, anti-aliasing and exact PCM. The benchmark runs the worklet callbacks in Node at 48 kHz stereo and prints CPU time for four seconds of scratching. It excludes Chrome, decoding and rendering.
- `node tools/listen.mjs` compares three made-up FLAC tracks with all 220,500 original frames in a muted browser. It also reverses past a pause and a seek, checks title and lyric changes, skips and drags across a sample-rate change.
- `node tools/rewind.mjs` compares independently decoded reverse blocks with a continuous decode, then pulls through four generated songs in muted Chrome. Add `--quick` to run only the fastest pull. The browser checks require Chrome and FFmpeg.
- `node tools/scratch.mjs --record` measures both latency hints, drives Chrome's mouse and checks travel, release, a reverse flick and case rotation. It overwrites `docs/scratch.mp4` with the rendered stage, a pointer marker and the player's audio.

### Reverse travel on the test PC

| Generated stereo at 48 kHz | −1× | −4× | −8× |
| --- | ---: | ---: | ---: |
| VBR MP3 | 44.078 s | 44.049 s | 44.038 s |
| FLAC | 44.057 s | 44.067 s | 44.067 s |

Every pull reached the first sample from just inside song four. Startup timing accounts for the small differences.
All six travelled 42 seconds within 1 ms after settling, then reached the beginning and returned at +8×
to within 1 ms of the grab, with no observed stalls. All 2,929,322 stereo frames per format matched the forward decode exactly.
The stereo ring held at most 13.18 MiB. Chrome sampled the feeder's JS heap and backing storage every 250 ms.
It peaked at 27.10 MiB in the full run and 36.14 MiB on a separate −8× repeat, with under 1.58 MiB retained
after collection. These measurements exclude browser and native codec overhead.

At 48 kHz on the test PC, muted Chrome reported 20 ms base latency for `playback` and 10 ms for `interactive`.
Both reported zero output latency in the muted test. Physical speaker and device latency remain unmeasured.
The direct player uses `interactive` from the start to keep the same output and playhead throughout a grab.
