// SPDX-License-Identifier: GPL-3.0-or-later
// WinRT calling pattern adapted from the private Antumi prototype.
export const windowsScript = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$op = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1')
} | Select-Object -First 1
function Await-Result($operation, [Type]$type) {
  $task = $op.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.GetAwaiter().GetResult()
}

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$query = ConvertFrom-Json ([Console]::In.ReadToEnd())
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$mediaType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
$manager = Await-Result ($managerType::RequestAsync()) $managerType
$current = $manager.GetCurrentSession()
$currentId = if ($null -ne $current) { $current.SourceAppUserModelId } else { '' }
$sessions = @($manager.GetSessions() | Select-Object -First 33)
$overflow = $sessions.Count -gt 32
$ids = @($sessions | Select-Object -First 32 | ForEach-Object { $_.SourceAppUserModelId })
if ($query.pin) { $id = $query.pin } else { $id = $currentId }
$found = @($sessions | Where-Object { $_.SourceAppUserModelId -ceq $id })
$snapshot = @{ current = $currentId; sessions = $ids; selected = $null; accepted = $false; overflow = $overflow }
if (!$overflow -and $found.Count -eq 1 -and $id) {
  $session = $found[0]
  $props = Await-Result ($session.TryGetMediaPropertiesAsync()) $mediaType
  $timeline = $session.GetTimelineProperties()
  $info = $session.GetPlaybackInfo()
  $control = $info.Controls
  $start = $timeline.StartTime.TotalMilliseconds
  $end = $timeline.EndTime.TotalMilliseconds
  $min = $timeline.MinSeekTime.TotalMilliseconds
  $max = $timeline.MaxSeekTime.TotalMilliseconds
  $caps = @{
    previous = $control.IsPreviousEnabled; play = $control.IsPlayEnabled; pause = $control.IsPauseEnabled
    next = $control.IsNextEnabled; seek = ($control.IsPlaybackPositionEnabled -and $end -gt $start -and $max -gt $min)
  }
  $signature = @($session.SourceAppUserModelId, $props.Title, $props.Artist, $props.AlbumTitle, $props.TrackNumber, $start, $end)
  $sha = [Security.Cryptography.SHA256]::Create()
  $tag = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress -InputObject $signature)))).Replace('-', '').ToLowerInvariant()
  $sha.Dispose()
  $snapshot.selected = @{
    id = $id; tag = $tag; title = $props.Title; artist = $props.Artist; album = $props.AlbumTitle
    status = [string]$info.PlaybackStatus; position = $timeline.Position.TotalMilliseconds; hasArt = ($null -ne $props.Thumbnail)
    rate = $info.PlaybackRate; duration = $end; start = $start; seekMin = $min; seekMax = $max; capabilities = $caps
  }
  if ($query.action) {
    $check = $manager.GetCurrentSession()
    if (($query.pin -or ($check -and $check.SourceAppUserModelId -ceq $id)) -and
        $query.id -ceq $id -and $query.tag -ceq $tag -and $caps[$query.action]) {
      switch ($query.action) {
        'previous' { $snapshot.accepted = Await-Result ($session.TrySkipPreviousAsync()) ([bool]) }
        'next' { $snapshot.accepted = Await-Result ($session.TrySkipNextAsync()) ([bool]) }
        'play' { $snapshot.accepted = Await-Result ($session.TryPlayAsync()) ([bool]) }
        'pause' { $snapshot.accepted = Await-Result ($session.TryPauseAsync()) ([bool]) }
        'seek' {
          if ($query.position -ge $min -and $query.position -le $max -and $query.position -ge 0) {
            $ticks = [TimeSpan]::FromMilliseconds($query.position).Ticks
            $snapshot.accepted = Await-Result ($session.TryChangePlaybackPositionAsync($ticks)) ([bool])
          }
        }
      }
    }
  } elseif ($query.art -and $props.Thumbnail) {
    $art = $null
    try {
      $art = Await-Result ($props.Thumbnail.OpenReadAsync()) $streamType
      if ($art.Size -gt 0 -and $art.Size -le 380000) {
        $data = [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($art)
        $buffer = [IO.MemoryStream]::new()
        try {
          $chunk = [byte[]]::new(65536)
          do {
            $read = $data.Read($chunk, 0, $chunk.Length)
            if ($buffer.Length + $read -gt 380000) { break }
            $buffer.Write($chunk, 0, $read)
          } while ($read -gt 0)
          if ($read -eq 0) { $snapshot.art = [Convert]::ToBase64String($buffer.ToArray()) }
        } finally {
          $buffer.Dispose()
          $data.Dispose()
        }
      }
    } catch {
      # Metadata still describes a usable session when its thumbnail is gone.
    } finally {
      if ($art) { $art.Dispose() }
    }
  }
}
[Console]::Write((ConvertTo-Json -Compress -Depth 6 -InputObject $snapshot))
`
