# Shelfworn Now Playing for Orca

The sidebar shows the current Windows media session as a Shelfworn jewel case. It
uses the thumbnail supplied by Windows, or prints the track and artist on a
sleeve when artwork is missing. Auto favors confirmed music and manual mode
selects a session to display. Playback stays with the player.

The Windows x64 helper reads session state with WinRT. The panel talks to a
trusted Orca worker, which verifies the helper's build identity and starts it
with private stdin and stdout. The manifest requests zero Orca capabilities.
The trusted worker still runs with the desktop user's access.

## Build and inspect locally

Use Windows x64, Node 24, the .NET 10.0.405 SDK, and the dependencies pinned in
the repository lockfile. The stage is self-contained on .NET 10.0.16 and uses
Windows SDK .NET Ref 10.0.19041.56.

Use a local feed with signed NuGet packages. For the pinned SDK, the restore
inputs are `Microsoft.NETCore.App.Runtime.win-x64`,
`Microsoft.WindowsDesktop.App.Runtime.win-x64`,
`Microsoft.AspNetCore.App.Runtime.win-x64`, and `Microsoft.NET.ILLink.Tasks`
at 10.0.16, plus `Microsoft.Windows.SDK.NET.Ref` at 10.0.19041.56. Verify
the packages against your trusted NuGet policy before restoring.

Run from the repository root. Set `$dotnet` to the pinned SDK's executable,
`$feed` to the local feed directory, `$cache` to a local restore cache, and
`$out` to a fresh staging directory outside the repository.

```powershell
npm ci --ignore-scripts
$repo = (Get-Location).Path
$plugin = Join-Path $repo 'plugins/shelfworn-orca'
node "$plugin/panel/build.mjs" --deps-dir $repo
& "$plugin/package.ps1" -OutputRoot $out -NuGetCache $cache -PackageSource $feed -DotNetExe $dotnet -PanelFiles @('index.html','panel.js','panel.css','assets/case.glb','LICENSES.md')
orca plugin inspect "$out/plugin" --json
```

The build generates `panel/panel.js` and copies the tracked jewel-case model into
the panel's runtime assets. The staging script generates the compressed,
untrimmed helper and its file hashes, and puts build intermediates beside the
staged plugin. Inspect the full folder to check its size, contents and requested
grant before any separately authorized activation. See [the notices](NOTICE.md)
and [panel attribution](panel/LICENSES.md) for distribution considerations.

## Run synthetic tests

Use a separate fixture directory and a fresh artifact directory, outside the
staged plugin. In the commands below, `$fixtureOut`, `$fixtureBuild`, and
`$scratch` are local paths, with the scratch directory already created.

```powershell
& $dotnet publish "$plugin/test/Fixtures.csproj" -c Release --self-contained true --artifacts-path $fixtureBuild --output $fixtureOut --packages $cache --source $feed -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true
$env:SHELFWORN_FIXTURE_EXE = Join-Path $fixtureOut 'Shelfworn.Fixtures.exe'
$env:SHELFWORN_TEST_DIR = $scratch
& $env:SHELFWORN_FIXTURE_EXE
$env:SHELFWORN_TEST_JPEG = & $env:SHELFWORN_FIXTURE_EXE jpeg
node --test "$plugin/test/bridge.test.mjs" "$plugin/test/integration.test.mjs" "$plugin/panel/tests/*.test.mjs"
```

The fixtures publish fabricated states through private stdio and decode
synthetic rasters. They never use live player sessions. The panel build must run
before the packaging tests so those tests can inspect the bundle and model.
