param(
  [int]$PollMs = 350
)

# Launched with: powershell.exe -MTA -NoProfile -ExecutionPolicy Bypass -File smtc-worker.ps1
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding  = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

# Background stdin reader on a dedicated .NET Thread so blocking ReadLine() NEVER stalls the SMTC poll loop
Add-Type -TypeDefinition @"
using System;
using System.Collections.Concurrent;
using System.Threading;

public static class StdinPump {
    public static readonly ConcurrentQueue<string> Queue = new ConcurrentQueue<string>();
    public static volatile bool Eof = false;

    public static void Start() {
        var t = new Thread(() => {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    Queue.Enqueue(line);
                }
            } catch {
            } finally {
                Eof = true;
            }
        });
        t.IsBackground = true;
        t.Start();
    }
}
"@

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($winRtTask, $resultType, [int]$timeoutMs = 1500) {
  if ($null -eq $winRtTask) { return $null }
  try {
    $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($winRtTask))
    if ($netTask.Wait($timeoutMs) -and $netTask.IsCompleted -and -not $netTask.IsFaulted) {
      return $netTask.Result
    }
  } catch {}
  return $null
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null

function Emit-Json($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 4
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

$mgr = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 3000
if ($null -eq $mgr) {
  Emit-Json @{ type = 'error'; message = 'Failed to initialize Windows SMTC SessionManager' }
  exit 1
}

[StdinPump]::Start()
Emit-Json @{ type = 'ready' }

$script:cachedAppId = ''
$script:cachedTitle = ''
$script:cachedArtist = ''
$script:cachedAlbum = ''
$script:cachedDurMs = [int64]-1
$script:lastRawPosMs = [int64]-1
$script:lastMediaFetchMs = [int64]0

function Select-BestSession($manager) {
  $sessions = @($manager.GetSessions())
  if ($sessions.Count -eq 0) { return $null }

  foreach ($s in $sessions) {
    $app = [string]$s.SourceAppUserModelId
    $pb = $s.GetPlaybackInfo()
    if ($app -match 'qqmusic|QQMusic' -and $null -ne $pb -and $pb.PlaybackStatus.ToString() -eq 'Playing') {
      return $s
    }
  }
  foreach ($s in $sessions) {
    $pb = $s.GetPlaybackInfo()
    if ($null -ne $pb -and $pb.PlaybackStatus.ToString() -eq 'Playing') {
      return $s
    }
  }
  foreach ($s in $sessions) {
    $app = [string]$s.SourceAppUserModelId
    if ($app -match 'qqmusic|QQMusic') {
      return $s
    }
  }
  $cur = $manager.GetCurrentSession()
  if ($null -ne $cur) { return $cur }
  return $sessions[0]
}

function Read-SessionSnapshot($manager, [bool]$forceMedia = $false) {
  $nowMs = [int64][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $s = Select-BestSession $manager
  if ($null -eq $s) {
    $script:cachedAppId = ''
    $script:cachedTitle = ''
    $script:cachedArtist = ''
    $script:cachedAlbum = ''
    $script:cachedDurMs = [int64]-1
    return @{
      type = 'state'
      hasSession = $false
      appId = ''
      title = ''
      artist = ''
      album = ''
      status = 'stopped'
      positionMs = 0
      durationMs = 0
      lastUpdatedMs = 0
      sampledAtMs = $nowMs
    }
  }

  $appId = [string]$s.SourceAppUserModelId
  $preTl = $s.GetTimelineProperties()
  $preDurMs = if ($null -ne $preTl) { [int64][Math]::Max(0, [Math]::Round($preTl.EndTime.TotalMilliseconds)) } else { [int64]0 }
  $preRawPosMs = if ($null -ne $preTl) { [int64][Math]::Max(0, [Math]::Round($preTl.Position.TotalMilliseconds)) } else { [int64]0 }
  $posRestarted = ($script:lastRawPosMs -gt 5000 -and $preRawPosMs -lt 2500)

  $needMedia = $forceMedia -or
    ($appId -ne $script:cachedAppId) -or
    ($preDurMs -ne $script:cachedDurMs) -or
    $posRestarted -or
    ([string]::IsNullOrEmpty($script:cachedTitle)) -or
    (($nowMs - $script:lastMediaFetchMs) -ge 1000)

  # Fetch media properties BEFORE reading final timeline & UtcNow so positionMs is never stale by TryGetMediaPropertiesAsync latency!
  if ($needMedia) {
    $media = Await-WinRT ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 1200
    $script:cachedAppId = $appId
    $script:cachedDurMs = $preDurMs
    if ($null -ne $media) {
      $script:cachedTitle = if ($null -ne $media.Title) { [string]$media.Title } else { '' }
      $script:cachedArtist = if ($null -ne $media.Artist) { [string]$media.Artist } else { '' }
      $script:cachedAlbum = if ($null -ne $media.AlbumTitle) { [string]$media.AlbumTitle } else { '' }
    }
    $script:lastMediaFetchMs = [int64][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }

  $nowMs = [int64][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $pb = $s.GetPlaybackInfo()
  $tl = $s.GetTimelineProperties()

  $rawStatus = if ($null -ne $pb) { $pb.PlaybackStatus.ToString().ToLowerInvariant() } else { 'stopped' }
  $status = switch ($rawStatus) {
    'playing' { 'playing' }
    'paused'  { 'paused' }
    default   { 'stopped' }
  }

  $posMs = [int64]0
  $durMs = [int64]0
  $lastUpdatedMs = [int64]0

  if ($null -ne $tl) {
    $rawPosMs = [int64][Math]::Max(0, [Math]::Round($tl.Position.TotalMilliseconds))
    $script:lastRawPosMs = $rawPosMs
    $posMs = $rawPosMs
    $durMs = [int64][Math]::Max(0, [Math]::Round($tl.EndTime.TotalMilliseconds))
    $script:cachedDurMs = $durMs
    try {
      if ($tl.LastUpdatedTime.Year -gt 1970) {
        $lastUpdatedMs = [int64]$tl.LastUpdatedTime.ToUnixTimeMilliseconds()
        if ($status -eq 'playing' -and $lastUpdatedMs -gt 0 -and $nowMs -ge $lastUpdatedMs) {
          $delta = $nowMs - $lastUpdatedMs
          if ($delta -lt 600000) {
            $posMs = $posMs + $delta
          }
        }
      }
    } catch {}
    if ($durMs -gt 0 -and $posMs -gt $durMs) { $posMs = $durMs }
  }

  return @{
    type = 'state'
    hasSession = $true
    appId = $appId
    title = $script:cachedTitle
    artist = $script:cachedArtist
    album = $script:cachedAlbum
    status = $status
    positionMs = $posMs
    durationMs = $durMs
    lastUpdatedMs = $lastUpdatedMs
    sampledAtMs = $nowMs
  }
}

function Handle-Command($manager, $line) {
  if ([string]::IsNullOrWhiteSpace($line)) { return }
  try {
    $cmd = $line | ConvertFrom-Json
  } catch {
    return
  }
  $s = Select-BestSession $manager
  if ($null -eq $s) {
    Emit-Json @{ type = 'ack'; id = $cmd.id; action = $cmd.action; ok = $false; reason = 'no_session' }
    return
  }
  $ok = $false
  switch ($cmd.action) {
    'next'   { $ok = [bool](Await-WinRT ($s.TrySkipNextAsync()) ([bool]) 1500) }
    'prev'   { $ok = [bool](Await-WinRT ($s.TrySkipPreviousAsync()) ([bool]) 1500) }
    'toggle' { $ok = [bool](Await-WinRT ($s.TryTogglePlayPauseAsync()) ([bool]) 1500) }
    'play'   { $ok = [bool](Await-WinRT ($s.TryPlayAsync()) ([bool]) 1500) }
    'pause'  { $ok = [bool](Await-WinRT ($s.TryPauseAsync()) ([bool]) 1500) }
    'seek' {
      $ms = [int64]$cmd.positionMs
      if ($ms -lt 0) { $ms = 0 }
      $ticks = [int64]($ms * 10000)
      $ok = [bool](Await-WinRT ($s.TryChangePlaybackPositionAsync($ticks)) ([bool]) 1500)
    }
  }
  Emit-Json @{ type = 'ack'; id = $cmd.id; action = $cmd.action; ok = $ok }
}

$lastPoll = [DateTime]::MinValue

while (-not [StdinPump]::Eof) {
  $cmdLine = $null
  $handledCmd = $false
  while ([StdinPump]::Queue.TryDequeue([ref]$cmdLine)) {
    Handle-Command $mgr $cmdLine
    $handledCmd = $true
  }

  if ($handledCmd) {
    Start-Sleep -Milliseconds 120
    Emit-Json (Read-SessionSnapshot $mgr $true)
    $lastPoll = [DateTime]::UtcNow
    continue
  }

  $now = [DateTime]::UtcNow
  if (($now - $lastPoll).TotalMilliseconds -ge $PollMs) {
    Emit-Json (Read-SessionSnapshot $mgr $false)
    $lastPoll = $now
  }
  Start-Sleep -Milliseconds 40
}
