# Makes "CDs 3D.lnk" in this folder: one click opens the collection, with no console window.
$root = Split-Path $PSScriptRoot
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $root 'CDs 3D.lnk'))
$link.TargetPath = "$env:SystemRoot\System32\conhost.exe"
$link.Arguments = "--headless `"$((Get-Command node).Source)`" server/index.mjs --open"
$link.WorkingDirectory = $root
$link.IconLocation = "$env:SystemRoot\System32\imageres.dll,170"
$link.Save()
"Created $($link.FullName)"
