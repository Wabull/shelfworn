# Android scratch investigation

Android currently plays through ExoPlayer in a MediaSessionService; WebView does not own that sound.
Recommend a native scratch path in the service, sharing the output and audio-focus lifecycle with playback.
Keep a bounded, decoded PCM window on both sides of the playhead, filled off the audio callback.
A native low-latency output and signed-rate resampler can read that window in either direction.
At 48 kHz, stereo float PCM takes about 384 KB per second: 20 seconds is about 7.7 MB.
The page would send angular movement and receive position; it must not send PCM over the bridge.
Switch ownership at a known rendered frame and crossfade aligned samples; prepare the return before release.
Media3 seek, decoder priming, device output buffers, and WebView messaging add variable latency.
Measure touch-to-sound latency and transition continuity on actual devices; do not promise gapless handoff from seek alone.
Handle calls, focus loss, app backgrounding, track boundaries and window misses explicitly in the service.
A Web Audio takeover would duplicate decoders and contend with Media3; WebView sleep and bridge timing make it less attractive.
