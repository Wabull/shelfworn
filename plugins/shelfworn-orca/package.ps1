# SPDX-License-Identifier: GPL-3.0-or-later
[CmdletBinding(DefaultParameterSetName = 'Integration')]
param(
    [Parameter(Mandatory)][string]$OutputRoot,
    [Parameter(Mandatory)][string]$NuGetCache,
    [Parameter(Mandatory)][string]$PackageSource,
    [Parameter(Mandatory)][string]$DotNetExe,
    [Parameter(Mandatory, ParameterSetName = 'Integration')][string[]]$PanelFiles,
    [Parameter(Mandatory, ParameterSetName = 'Review')][string]$ReviewStub
)
$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$cache = (Resolve-Path -LiteralPath $NuGetCache).Path
$feed = (Resolve-Path -LiteralPath $PackageSource).Path
$sdk = (Resolve-Path -LiteralPath $DotNetExe).Path
$output = [IO.Path]::GetFullPath($OutputRoot)
$sourcePrefix = [IO.Path]::GetFullPath($source).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
if ($output -eq $source -or $output.StartsWith($sourcePrefix, [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $output)) {
    throw 'OutputRoot must be fresh and outside the plugin source folder.'
}

function Assert-RegularFile([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a regular file.'
    }
}

function Copy-PanelFile([string]$RelativePath) {
    if ($RelativePath -cnotmatch '^[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*/?[a-zA-Z0-9_.-]*\.(?:html|css|js|mjs|glb|wasm|woff2|txt|md|svg|json|png|jpe?g|webp)$' -or
        $RelativePath.Split('/') -contains '..') {
        throw 'The panel allowlist must contain relative runtime paths only.'
    }
    $from = Join-Path "$source/panel" $RelativePath
    Assert-RegularFile $from
    $directory = (Get-Item -LiteralPath $from).Directory
    $panelRoot = Get-Item -LiteralPath "$source/panel"
    while ($true) {
        if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Linked panel paths are excluded from packaging.'
        }
        if ($directory.FullName -eq $panelRoot.FullName) { break }
        $directory = $directory.Parent
    }
    $to = Join-Path "$plugin/panel" $RelativePath
    New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
    Copy-Item -LiteralPath $from -Destination $to
}

$plugin = Join-Path $output 'plugin'
$runtime = Join-Path $plugin 'bin/win-x64'
New-Item -ItemType Directory -Path $runtime,"$plugin/worker","$plugin/panel","$plugin/notices" | Out-Null
if ($PSCmdlet.ParameterSetName -eq 'Review') {
    Assert-RegularFile $ReviewStub
    Copy-Item -LiteralPath $ReviewStub -Destination "$plugin/panel/index.html"
} else {
    if ($PanelFiles -cnotcontains 'index.html') { throw 'The panel allowlist must contain index.html.' }
    foreach ($file in $PanelFiles) { Copy-PanelFile $file }
    Copy-Item -LiteralPath "$source/../../licenses/fsr1.txt" -Destination "$plugin/notices/fsr1-LICENSE.txt"
}

$published = Join-Path $output 'build/published'
& $sdk publish "$source/native/Shelfworn.Media.csproj" --configuration Release --artifacts-path "$output/build" `
    --output $published --packages $cache --source $feed --disable-build-servers -p:NuGetAudit=false
if ($LASTEXITCODE) { throw "Native publish failed with exit code $LASTEXITCODE." }
foreach ($item in Get-ChildItem -LiteralPath $published -Force) {
    Assert-RegularFile $item.FullName
    if ($item.Name -eq 'createdump.exe') { continue }
    if ($item.Name -eq 'Shelfworn.Media.exe' -or $item.Name -cmatch '\.(?:dll|deps\.json|runtimeconfig\.json)$') {
        Copy-Item -LiteralPath $item.FullName -Destination $runtime
    } else {
        throw "Unexpected publish output $($item.Name)."
    }
}

Copy-Item -LiteralPath "$source/orca-plugin.json","$source/NOTICE.md" -Destination $plugin
Copy-Item -LiteralPath "$source/../../LICENSE" -Destination "$plugin/LICENSE"
foreach ($file in @('main.mjs','bridge.mjs','contract.mjs','helper.mjs')) {
    Copy-Item -LiteralPath "$source/worker/$file" -Destination "$plugin/worker/$file"
}

$assetsFile = Get-ChildItem -LiteralPath "$output/build/obj/Shelfworn.Media" -Filter 'project.assets.json' -Recurse -File |
    Select-Object -First 1
$assets = Get-Content -LiteralPath $assetsFile.FullName -Raw | ConvertFrom-Json
$downloads = $assets.project.frameworks.PSObject.Properties.Value.downloadDependencies
$runtimeVersion = ($downloads | Where-Object name -EQ 'Microsoft.NETCore.App.Runtime.win-x64').version.Trim('[',']').Split(',')[0].Trim()
$sdkVersion = ($downloads | Where-Object name -EQ 'Microsoft.Windows.SDK.NET.Ref').version.Trim('[',']').Split(',')[0].Trim()
$runtimeNotice = Join-Path $cache "microsoft.netcore.app.runtime.win-x64/$runtimeVersion"
$windowsSdk = Join-Path $cache "microsoft.windows.sdk.net.ref/$sdkVersion/microsoft.windows.sdk.net.ref.nuspec"
Copy-Item -LiteralPath "$runtimeNotice/LICENSE.TXT" -Destination "$plugin/notices/dotnet-LICENSE.txt"
Copy-Item -LiteralPath "$runtimeNotice/THIRD-PARTY-NOTICES.TXT" -Destination "$plugin/notices/dotnet-THIRD-PARTY-NOTICES.txt"
Copy-Item -LiteralPath $windowsSdk -Destination "$plugin/notices/windows-sdk.nuspec"

$identity = [ordered]@{}
foreach ($item in Get-ChildItem -LiteralPath $runtime -Force | Sort-Object Name) {
    Assert-RegularFile $item.FullName
    if ($item.Name -cnotmatch '^[a-zA-Z0-9_.-]+\.(?:exe|dll|deps\.json|runtimeconfig\.json)$') {
        throw "Unexpected publish output $($item.Name)."
    }
    $identity[$item.Name] = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
}
if (-not $identity.Contains('Shelfworn.Media.exe')) { throw 'The fixed helper executable is missing.' }
$json = ConvertTo-Json -InputObject $identity -Depth 3
[IO.File]::WriteAllText("$plugin/worker/build-identity.mjs", "export default Object.freeze($json)`n")
Get-Item -LiteralPath "$plugin/orca-plugin.json" | Select-Object -ExpandProperty FullName
