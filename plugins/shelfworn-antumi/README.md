# Shelfworn for Antumi

The Antumi sidebar uses the single-shelf Orca renderer, interaction code, and models from 96f84702d3f2ae04481b75fd04ef91e5147d2eee. The verified snapshot SHA-256 is 1a4343f7f46517a034d59eebf02e8e79f32b66ecb0becf9a9b03d412e26b2141. The vendored snapshot and its notices are in orca-source/. See NOTICE.md for license details.

The adapter contributes one framed sidebar. The frame uses the released page SDK to send bounded requests and retain selection, case, track row, filter, layout, and volume settings. Model bytes enter the existing Three.js loader from typed arrays. The original DSP runs through a Web Audio callback because the released frame CSP provides neither Worker nor worklet support. The frame uses its CSS fallback fonts.

## Build and verify

Run these commands on Windows x64 from this directory. The verified build used Node 24.18.0. Supply an existing local Antumi repository containing f006d89a129c801f1e117dfe65198a10a9f11f5c, the already provisioned Antumi dependency tree, and an existing Chromium executable for visual verification. The packager uses Python 3. The preparation step verifies the lockfile integrity of Three.js, esbuild, and its Windows x64 executable against an existing npm content cache. Set SHELFWORN_NPM_CACHE to the cache's _cacache directory if it differs from the Windows default.

```powershell
$env:SHELFWORN_HOST_REPO = '<Antumi Git checkout containing f006d89a>'
$env:SHELFWORN_HOST_TOOLS = '<existing Antumi checkout with dependencies>'
$env:SHELFWORN_CHROME = '<existing Chromium executable>'
python -B tools/prepare.py
node .work/orca/orca/build.mjs
node tools/test.mjs
node tools/build.mjs
$firstDigest = (Get-FileHash dist/shelfworn-antumi.zip -Algorithm SHA256).Hash
node tools/build.mjs
if ($firstDigest -ne (Get-FileHash dist/shelfworn-antumi.zip -Algorithm SHA256).Hash) {
    throw 'The repeated build produced a different ZIP.'
}
node tools/verify-package.mjs --visual
```

The build reads the pinned Antumi Git objects, builds from the vendored Orca source, and stages the ZIP with fixed entry order and timestamps. It prints the compressed, expanded, and frame sizes and the ZIP digest. The package contains only the manifest, backend, frame files, and licensing. Its files and limits are checked by the released package and frame loaders.

Use the verifier without --visual to run the packaged backend checks without a browser. The visual verifier serves only on loopback. It loads the original Orca panel and the extracted Antumi package with the same generated fixture library, an isolated Chromium profile with muted output, a simulated host using the released frame CSP, and the real released plugin subprocess runner. Four screenshots and a method-only request trace are written to evidence/. Generated data, evidence, dependencies, and the ZIP stay in ignored directories. The test suite uses disposable files, mock services, and synthetic tracks. It excludes Orca's native executable fixture and its Orca-specific packaging checks.

## Host and source boundaries

- The local folder is chosen explicitly. The index and folder identity are stored in plugin data. A missing folder stays selected. A replacement at the saved path is refused until the user explicitly selects it.
- The original Windows helper is about 42 MiB expanded. Antumi v2026.12.1 limits both the compressed and expanded package to 32 MiB. The candidate declares use of Windows PowerShell and uses the system WinRT APIs for optional Windows Now Playing and the folder picker. These require a separate authorized desktop test. The packaged verifier leaves Windows media access off and adapter tests simulate sessions, source selection, and seek.
- Nuclear and Spotube accept explicitly configured HTTP loopback endpoints and optional read-only data directories. Requests are confined to those endpoints and the exact artwork origins declared in the manifest. Blank endpoints keep the sources off. Spotube uses its native paired transport by default. Scratch Deck remains opt-in. The simulation tests exercise pairing, pause confirmation, source switching, and offline behavior.
- Sidebar browser checks cover the frame and backend using the released protocol. Native dock behavior, physical audio output, Windows picker and WinRT, and interoperability with installed players remain held for independent authorization. A destroyed frame releases its local audio context. Frame state restores the selection on recreation. Live playback across a desktop dock close has not been verified. WinRT sessions that expose the same application and unchanged track metadata may be indistinguishable across plugin subprocesses.

See UPSTREAM.md for the reviewed revisions, compatible changes, and scope holds.
