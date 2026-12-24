# Shelfworn Now Playing

Shelfworn is by Isaias Cáceres and its contributors. This plugin is based on the
[GPL-3.0-or-later Shelfworn project](https://github.com/icacerescai/shelfworn) at
revision `6cf475221aaa7de346e885746ddd8c64218074b0`.
Changes dated 2026-12-23 add the Orca manifest, Windows media-session helper,
Node bridge, review packaging and fabricated tests. See the base project's
`LICENSE` and `docs/licences.md`. Preserve corresponding source, build materials,
and notices if distributing the derivative.

The Windows package includes .NET and the Windows SDK .NET projection (including
WinRT.Runtime). See the bundled .NET license and third-party notices and the
Windows SDK package metadata under `notices/`. The Windows SDK package lists
its terms at [WinSDKLicenseURL](https://aka.ms/WinSDKLicenseURL). The
[C#/WinRT project](https://github.com/microsoft/CsWinRT) is published under MIT.

The Windows source has no npm runtime dependencies. The integrated visual
author's corresponding source and applicable notices must accompany the panel
assets. The integrated Orca sidebar and Windows helper read media-session
metadata and provide explicit user-triggered play, pause, previous, next, and
supported seek for the selected session. The existing player owns playback.
The package contains no music, audio, or third-party covers.
