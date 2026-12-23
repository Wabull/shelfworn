# Scratch playback contract

The playback side exposes `grab()`, `turn(deltaSeconds, atMilliseconds)`, and `release()`.
`deltaSeconds` is signed audio time since the last turn; a full forward turn is 1.8 seconds.
`atMilliseconds` is a monotonic pointer-event timestamp. The playback side reports position in seconds and signed rate.
The motion module owns projection and conversion of pointer movement to `deltaSeconds`; it calls this contract.
A grab belongs only to the sounding disc of an open case while the direct player is playing.
The direct player must handle cancellation, track changes, and a stationary hand as well as release.
AIMP and Android playback do not use the Web Audio scratch path.
