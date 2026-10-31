# TradeDesk one-click launcher (Windows PowerShell 5.1+).
#
#   TradeDesk.cmd                 start (or reopen) the desk and open its window
#   TradeDesk.cmd stop            stop the desk gracefully and report what its shutdown actually did
#   TradeDesk.cmd status          show what is running, and any automatic restarts
#   TradeDesk.cmd login           save / replace the R|Trader Pro login in Windows Credential Manager
#   TradeDesk.cmd forget-login    remove the saved login
#   TradeDesk.cmd schwab-login    log in to Schwab (stocks/ETFs/options; Schwab requires it every 7 days)
#   TradeDesk.cmd alpaca-keys     save / replace / forget the Alpaca API keys (stock trades, quotes, bars; --status, --forget)
#   TradeDesk.cmd shortcut        put a TradeDesk shortcut on the desktop
#   TradeDesk.cmd rebuild         force dependency, UI and bridge rebuild (with bridge checks)
#   TradeDesk.cmd backup <folder> [with-recordings]   back up desk state into a new subfolder of <folder> (no default
#                                 folder; it must exist), verified by restoring it into a scratch runtime (hashes equal)
#   TradeDesk.cmd backup-verify <backup folder>       re-check a backup against its manifest
#   TradeDesk.cmd restore <backup folder> [exact]     restore desk state (refused while the desk runs; what it replaces is
#                                 backed up first to runtime\backups\pre-restore-<time>)
#   TradeDesk.cmd provenance [<YYYY-MM-DD>|view]      recording manifests (files, sizes, SHA-256, sources, gaps) and lineage
#   TradeDesk.cmd em-calibration  expected-move calibration from TradeDesk's own chain captures
#   (docs/DEFINITIONS.md#platform-final)
#
# Everything it needs is found or prepared automatically: Node.js, npm packages, the UI
# build, the Rithmic bridge build and the saved login. It never places orders and never
# reads the saved password itself (only the bridge does).
#
# The desk server runs under scripts\desk\supervisor.mjs (started hidden here): it keeps every server log (rotated to
# timestamped files, never overwritten), writes a Node crash report on a fatal error, and restarts the server after an
# unexpected exit (5 s / 15 s / 60 s, at most 5 restarts an hour). "stop" is a requested stop and is never restarted.
param([Parameter(Position = 0)][string]$Action = 'start', [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Rest = @())
$ErrorActionPreference = 'Stop'
$Repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$Port = if ($env:TRADEDESK_PORT) { [int]$env:TRADEDESK_PORT } else { 8740 }
$Base = "http://127.0.0.1:$Port"
$Runtime = Join-Path $Repo 'runtime'
$DeskDir = Join-Path $Runtime 'desk'
$Bridge = Join-Path $Runtime 'rithmic-live\bin\TradeDesk.RithmicBridge.exe'
New-Item -ItemType Directory -Force -Path $DeskDir | Out-Null
$Log = Join-Path $DeskDir 'launcher.log'
function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color; Add-Content -Path $Log -Value ((Get-Date -Format s) + ' ' + $text) }

function Get-DeskHealth {
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri "$Base/api/health" -TimeoutSec 2; return ($r.Content | ConvertFrom-Json) } catch { return $null }
}
function Find-Node {
  $candidates = @()
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $candidates += $cmd.Source }
  $candidates += 'C:\Program Files\nodejs\node.exe', (Join-Path $Runtime 'node\node.exe')
  foreach ($c in $candidates) {
    if (-not (Test-Path $c)) { continue }
    $v = (& $c --version) -replace '^v', ''
    $p = $v.Split('.') | ForEach-Object { [int]$_ }
    if ($p[0] -gt 22 -or ($p[0] -eq 22 -and $p[1] -ge 13)) { return $c }
  }
  # Portable Node.js 22 LTS, verified against the official SHA-256 list.
  $version = 'v22.16.0'; $name = "node-$version-win-x64"
  Say "Node.js 22.13+ not found; downloading portable $version from nodejs.org..." 'Yellow'
  $tmp = Join-Path $env:TEMP "tradedesk-$name.zip"
  Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$version/$name.zip" -OutFile $tmp
  $sums = (Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$version/SHASUMS256.txt").Content
  $want = ($sums -split "`n" | Where-Object { $_ -match "  $name.zip$" }) -replace '\s+.*$', ''
  if ((Get-FileHash $tmp -Algorithm SHA256).Hash -ne $want.ToUpper()) { throw 'Downloaded Node.js failed its SHA-256 check.' }
  Expand-Archive $tmp -DestinationPath $Runtime -Force
  if (Test-Path (Join-Path $Runtime 'node')) { Remove-Item -Recurse -Force (Join-Path $Runtime 'node') }
  Rename-Item (Join-Path $Runtime $name) 'node'
  return (Join-Path $Runtime 'node\node.exe')
}
function Stamp([string]$name) { Join-Path $DeskDir ".$name.stamp" }
function Newest([string[]]$paths) {
  $t = [datetime]::MinValue
  foreach ($p in $paths) {
    $item = Get-Item -LiteralPath $p -ErrorAction SilentlyContinue
    if (-not $item) { continue }
    if ($item.PSIsContainer) {
      Get-ChildItem -LiteralPath $item.FullName -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { if ($_.LastWriteTime -gt $t) { $t = $_.LastWriteTime } }
    } elseif ($item.LastWriteTime -gt $t) { $t = $item.LastWriteTime }
  }
  return $t
}
function Ensure-Dependencies([string]$node, [switch]$Force) {
  $lockHash = (Get-FileHash (Join-Path $Repo 'package-lock.json')).Hash
  $stamp = Stamp 'deps'
  $have = if (Test-Path $stamp) { Get-Content $stamp } else { '' }
  if ($Force -or $have -ne $lockHash -or -not (Test-Path (Join-Path $Repo 'node_modules\dockview-core'))) {
    Say 'Installing packages (npm ci)...' 'Cyan'
    $npm = Join-Path (Split-Path $node) 'npm.cmd'
    Push-Location $Repo; try { & $npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm ci failed' } } finally { Pop-Location }
    Set-Content $stamp $lockHash
  }
}
function Ensure-UiBuild([string]$node, [switch]$Force) {
  $sources = @('src', 'desk.html', 'desk-popout.html', 'index.html', 'workspace.html', 'workspace-panel.html', 'workspace-popout.html', 'vite.config.ts', 'package-lock.json') | ForEach-Object { Join-Path $Repo $_ }
  $built = Join-Path $Repo 'dist\desk.html'
  if ($Force -or -not (Test-Path $built) -or (Newest $sources) -gt (Get-Item $built).LastWriteTime) {
    Say 'Building the desk UI...' 'Cyan'
    Push-Location $Repo; try { & $node 'node_modules\vite\bin\vite.js' build --logLevel warn; if ($LASTEXITCODE) { throw 'UI build failed' } } finally { Pop-Location }
  }
}
function Ensure-Bridge([switch]$Force) {
  $sdk = Join-Path $Runtime 'rithmic-plugin-probe\sdk\rapiplus.dll'
  if (-not (Test-Path $sdk)) { Say 'Rithmic SDK not present; live data unavailable (simulator and replay still work).' 'Yellow'; return $false }
  $sources = Join-Path $Repo 'scripts\rithmic_bridge'
  $worker = Join-Path $Runtime 'rithmic-live\bin\TradeDesk.RithmicBridge.Worker.dll'
  if ($Force -or -not (Test-Path $worker) -or -not (Test-Path $Bridge) -or (Newest @($sources)) -gt (Get-Item $worker).LastWriteTime) {
    Say 'Building the Rithmic bridge...' 'Cyan'
    $buildArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $sources 'build.ps1'))
    if ($Force) { $buildArgs += '-Checks' }
    & powershell.exe @buildArgs
    if ($LASTEXITCODE) { throw 'Bridge build failed' }
  }
  $config = Join-Path $Runtime 'rithmic-live\connection.config'
  if (-not (Test-Path $config)) {
    $candidate = Join-Path $Runtime 'rithmic-plugin-probe\paper-plugin-candidate.config'
    if (Test-Path $candidate) { Copy-Item $candidate $config } else { Say "Rithmic connection settings missing ($config); live data unavailable." 'Yellow'; return $false }
  }
  return $true
}
# TradeDesk's own credential helper (Windows Credential Manager); needs only the .NET Framework compiler.
$CredStore = Join-Path $DeskDir 'bin\TradeDesk.CredStore.exe'
function Ensure-CredStore {
  $src = Join-Path $Repo 'scripts\desk\CredStore.cs'
  if ((Test-Path $CredStore) -and (Get-Item $CredStore).LastWriteTime -ge (Get-Item $src).LastWriteTime) { return }
  $csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (-not (Test-Path $csc)) { $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe' }
  New-Item -ItemType Directory -Force -Path (Split-Path $CredStore) | Out-Null
  & $csc /nologo /optimize+ /target:exe "/out:$CredStore" $src | Out-Null
  if ($LASTEXITCODE) { throw 'Credential helper build failed' }
}
function Schwab-Status {
  # Prints login-needed / ok / expiring; reads only expiry fields (the server does the same).
  $node = Find-Node
  $out = & $node (Join-Path $Repo 'scripts\desk\schwab-login.mjs') --status 2>$null
  return "$out".Trim()
}
function Ensure-Schwab {
  try { Ensure-CredStore } catch { Say ('Schwab login helper unavailable: ' + $_.Exception.Message) 'Yellow'; return }
  $state = Schwab-Status
  if ($state -eq 'ok') { return }
  Say ''
  if ($state -eq 'expiring') { Say 'Your Schwab login expires within a day (Schwab requires a fresh login every 7 days).' 'Yellow' }
  else { Say 'Schwab (stocks, ETFs and options gamma) needs a login - Schwab requires one every 7 days.' 'Yellow' }
  $answer = Read-Host 'Log in to Schwab now? [Y/n]'
  if ($answer -match '^(n|no)$') { Say 'Skipped. Schwab data stays off until you run: TradeDesk.cmd schwab-login'; return }
  & (Find-Node) (Join-Path $Repo 'scripts\desk\schwab-login.mjs')
}
function Ensure-Login {
  & $Bridge --has-credentials | Out-Null
  if ($LASTEXITCODE -eq 0) { return }
  Say ''; Say 'One-time setup: TradeDesk needs your R|Trader Pro login to join it as a plug-in.' 'Yellow'
  Say 'It is stored only in Windows Credential Manager and read only by the TradeDesk bridge.' 'Yellow'
  $answer = Read-Host 'Save it now? [Y/n]'
  if ($answer -match '^(n|no)$') { Say 'Skipped. Live data stays off until you run: TradeDesk.cmd login'; return }
  & $Bridge --store-credentials
}
function Open-Window {
  $url = "$Base/"
  $chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  # App-mode window (no tabs/address bar) feels like a desktop application; pop-outs open as their own windows.
  if ($chrome) { Start-Process $chrome "--app=$url --start-maximized" } elseif ($edge) { Start-Process $edge "--app=$url --start-maximized" } else { Start-Process $url }
}
# The desk's main window title (desk.html); pop-outs have their own (desk-popout.html), so they are never taken for it.
$MainWindowTitle = 'TradeDesk Desk'
function Focus-DeskWindow([scriptblock]$Activate = { param($title) (New-Object -ComObject WScript.Shell).AppActivate($title) }) {
  # Bring an open desk window forward instead of opening a second main window (two main windows share one saved layout).
  try { return [bool](& $Activate $MainWindowTitle) } catch { return $false }
}
# ---- supervision (scripts\desk\supervisor.mjs) ------------------------------------------------------------------------
# The supervisor's state file, with Alive = its process still runs; $null when there is none or it cannot be read.
function Get-SupervisorState([string]$Path = (Join-Path $DeskDir 'supervisor.json')) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  try { $s = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop | ConvertFrom-Json } catch { return $null }
  $alive = $false
  if ($s.supervisorPid) { $alive = [bool](Get-Process -Id ([int]$s.supervisorPid) -ErrorAction SilentlyContinue) }
  $s | Add-Member -NotePropertyName Alive -NotePropertyValue $alive -Force
  return $s
}
function Format-Clock([double]$ms) { if (-not $ms) { return '?' }; return [DateTimeOffset]::FromUnixTimeMilliseconds([long]$ms).ToLocalTime().ToString('HH:mm') }
# Plain lines about automatic restarts for "status" (pure: tested in tests\desk-launcher-supervision.test.ps1).
function Format-SupervisorStatus($s, [double]$NowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {
  if (-not $s) { return @('Supervision: no supervisor state (started before automatic restarts existed, or never started).') }
  $lines = @()
  $recent = @($s.restarts | Where-Object { $_ -and $_.restarted -and ($NowMs - [double]$_.exitedAtMs) -lt 3600000 })
  $all = @($s.restarts | Where-Object { $_ -and $_.restarted })
  $state = "$($s.state)"
  if ($state -eq 'gave-up') { $lines += "Supervision: STOPPED RESTARTING after more than $($s.perHour) unexpected exits within an hour - start the desk again with TradeDesk.cmd once the cause is known." }
  elseif ($state -eq 'restarting' -and $s.Alive) { $lines += "Supervision: restarting after an unexpected exit (next start at $(Format-Clock $s.nextRestartAt))." }
  elseif (($state -eq 'running' -or $state -eq 'restarting') -and -not $s.Alive) { $lines += 'Supervision: the supervisor is not running (no automatic restart until the next start).' }
  elseif ($state -eq 'running') { $lines += "Supervision: on (hub heap limit $($s.heapMb) MB); $($recent.Count) restart(s) in the last hour, $($all.Count) since this start." }
  else { $lines += "Supervision: $state." }
  foreach ($r in @($s.restarts | Select-Object -Last 3)) {
    if (-not $r) { continue }
    $how = if ($r.signal) { "signal $($r.signal)" } else { "exit code $($r.code)" }
    $mem = if ($r.last) { "; last heap $([math]::Round([double]$r.last.heapUsed / 1MB)) MB, RSS $([math]::Round([double]$r.last.rss / 1MB)) MB" } else { '' }
    $what = if ("$($r.cause)" -eq 'hung') { "hub ended by the supervisor (no heartbeat answer for $([math]::Round([double]$r.silentMs / 1000)) s)" } else { 'unexpected exit' }
    $lines += "  $what at $(Format-Clock $r.exitedAtMs): $how$mem; report: $(if ($r.report) { $r.report } else { 'none written' })$(if ($r.restarted) { '; restarted' } else { '; NOT restarted' })"
  }
  return $lines
}
# Tell the supervisor that the coming exit is a requested stop (and cancel a restart it is waiting for).
function Write-StopRequest([string]$Id) { try { Set-Content -LiteralPath (Join-Path $DeskDir 'supervisor.stop') -Value $Id -Encoding ascii -ErrorAction Stop } catch { } }
function Clear-StopRequest { Remove-Item -LiteralPath (Join-Path $DeskDir 'supervisor.stop') -Force -ErrorAction SilentlyContinue }
# Keep the previous supervisor.err.log (the supervisor's own errors) under a timestamped name; it prunes old copies.
function Save-SupervisorErrLog {
  $f = Join-Path $DeskDir 'supervisor.err.log'
  $item = Get-Item -LiteralPath $f -ErrorAction SilentlyContinue
  if ($item -and $item.Length -gt 0) { Rename-Item -LiteralPath $f -NewName ('supervisor.err.' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log') -ErrorAction SilentlyContinue }
}
function Wait-DeskHealthy([int]$Seconds) {
  for ($i = 0; $i -lt $Seconds * 2; $i++) { $h = Get-DeskHealth; if ($h -and $h.desk) { return $h }; Start-Sleep -Milliseconds 500 }
  return $null
}
function Start-Desk {
  $health = Get-DeskHealth
  if ($health -and $health.desk) {
    if (Focus-DeskWindow) { Say "TradeDesk is already running at $Base - its window is brought forward." 'Green'; return }
    Say "TradeDesk is already running at $Base - opening it." 'Green'; Open-Window; return
  }
  if ($health) { throw "Port $Port is used by another TradeDesk mode (not the desk). Stop it first, or set TRADEDESK_PORT." }
  $sup = Get-SupervisorState
  if ($sup -and $sup.Alive -and "$($sup.state)" -eq 'restarting') {
    Say "TradeDesk is restarting after an unexpected exit (next start at $(Format-Clock $sup.nextRestartAt)); waiting for it..." 'Yellow'
    if (Wait-DeskHealthy 90) { Say "TradeDesk is running at $Base" 'Green'; Open-Window; return }
    throw 'The desk did not come back from its automatic restart (see runtime\desk\launcher.log and server.err.log).'
  }
  $node = Find-Node; Say "Node.js: $node"
  Ensure-Dependencies $node
  Ensure-UiBuild $node
  $live = $false
  try { $live = Ensure-Bridge } catch { Say ("Bridge unavailable: " + $_.Exception.Message) 'Yellow' }
  Ensure-Schwab
  if ($live) {
    Ensure-Login
    if (-not (Get-Process -Name 'Rithmic Trader Pro' -ErrorAction SilentlyContinue)) { Say 'R|Trader Pro is not running. Start it (Allow Plug-ins on) - the desk connects as soon as it is up; use the Rithmic chip to retry.' 'Yellow' }
  }
  Say 'Starting the desk server (supervised: restarted automatically after an unexpected exit)...' 'Cyan'
  $env:TRADEDESK_PORT = "$Port"
  Clear-StopRequest; Save-SupervisorErrLog
  # The supervisor rotates server.log / server.err.log (never truncated), starts the hub with crash reports and its heap
  # limit, and writes server.pid and supervisor.json.
  $p = Start-Process -FilePath $node -ArgumentList 'scripts\desk\supervisor.mjs' -WorkingDirectory $Repo -WindowStyle Hidden -PassThru `
    -RedirectStandardError (Join-Path $DeskDir 'supervisor.err.log')
  for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; $health = Get-DeskHealth; if ($health -and $health.desk) { break }; if ($p.HasExited) { break } }
  if (-not ($health -and $health.desk)) { Get-Content (Join-Path $DeskDir 'server.err.log') -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Say $_ 'Red' }; Get-Content (Join-Path $DeskDir 'supervisor.err.log') -Tail 5 -ErrorAction SilentlyContinue | ForEach-Object { Say $_ 'Red' }; throw 'The desk server did not start (see runtime\desk\server.err.log and launcher.log).' }
  Say "TradeDesk is running at $Base" 'Green'
  Open-Window
}
# The desk records its actual shutdown outcome in runtime\desk\shutdown-result.json (server/desk/shutdown.mjs). Only a
# result carrying this stop's request id and the desk's pid counts; the window or health check going away proves
# nothing about the recordings or the Rithmic bridge. Returns Status clean | errors | unknown and the lines to show.
function Read-ShutdownResult([string]$Path, [string]$RequestId, [int]$DeskPid) {
  $unknown = { param($why) [pscustomobject]@{ Status = 'unknown'; Lines = @($why) } }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return (& $unknown 'the desk recorded no shutdown result') }
  try { $r = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop | ConvertFrom-Json } catch { return (& $unknown 'the shutdown result could not be read') }
  if (-not $RequestId -or "$($r.requestId)" -ne $RequestId -or [int]$r.pid -ne $DeskPid) { return (& $unknown ('the only shutdown result is from an earlier stop (request ' + $r.requestId + ', pid ' + $r.pid + ')')) }
  if ($r.state -ne 'stopped') { return (& $unknown 'the desk began stopping but recorded no result') }
  if ($r.ok -ne $true -or @($r.errors).Count -gt 0) { return [pscustomobject]@{ Status = 'errors'; Lines = @($r.errors | ForEach-Object { "$_" }) } }
  $lines = @()
  $rec = $r.report.recorder
  if ($rec.state -eq 'closed') { $lines += 'recorder closed' + $(if ([int]$rec.failuresTotal -gt 0) { " ($($rec.failuresTotal) recording write failure(s) earlier in the session; see the desk status)" } else { '' }) } else { $lines += 'recorder ' + $rec.state }
  if ($r.report.replays) { $lines += "replay checkpoints written: $($r.report.replays.checkpointsWritten) of $($r.report.replays.open)" }
  foreach ($p in $r.report.sources.PSObject.Properties) { $lines += "$($p.Name): $($p.Value)" }
  return [pscustomobject]@{ Status = 'clean'; Lines = $lines }
}
function Stop-Desk([scriptblock]$Health = { Get-DeskHealth }, [int]$WaitMs = 500, [int]$Tries = 40) {
  $h = & $Health
  if (-not ($h -and $h.desk)) {
    # Between an unexpected exit and its automatic restart nothing answers, but the supervisor would start it again.
    $sup = Get-SupervisorState
    if ($sup -and $sup.Alive -and "$($sup.state)" -eq 'restarting') {
      Write-StopRequest 'stop-during-restart'
      for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 250; $sup = Get-SupervisorState; if (-not ($sup -and $sup.Alive)) { break } }
      Say 'TradeDesk was waiting to restart after an unexpected exit; the restart is cancelled and the desk is stopped.' 'Yellow'
      return 'not-running'
    }
    Say 'TradeDesk is not running.'; return 'not-running'
  }
  $token = Get-Content (Join-Path $DeskDir 'control.token') -ErrorAction Stop
  $id = [guid]::NewGuid().ToString()
  $resultPath = Join-Path $DeskDir 'shutdown-result.json'
  Write-StopRequest $id # a requested stop: the supervisor does not restart the desk after it exits
  try { $reply = Invoke-RestMethod -UseBasicParsing -Method Post -Uri "$Base/api/desk/shutdown" -Headers @{ 'X-TradeDesk-Token' = $token; 'X-TradeDesk-Request' = $id } -TimeoutSec 5 }
  catch { Clear-StopRequest; Say ('The shutdown request failed (' + $_.Exception.Message + '); recording flush and Rithmic bridge logout are NOT confirmed.') 'Red'; return 'unknown' }
  # A shutdown already under way keeps its own id: its result is the one to read.
  if ($reply.requestId) { $id = "$($reply.requestId)" }
  $deskPid = [int]$reply.pid
  $gone = $false
  for ($i = 0; $i -lt $Tries; $i++) { Start-Sleep -Milliseconds $WaitMs; if (-not (& $Health)) { $gone = $true; break } }
  $out = Read-ShutdownResult $resultPath $id $deskPid
  if (-not $gone) {
    Say ('The desk did not exit within ' + [int]($Tries * $WaitMs / 1000) + ' seconds; its shutdown result: ' + $out.Status + '.') 'Yellow'
    foreach ($l in $out.Lines) { Say ('  ' + $l) 'Yellow' }
    return 'unknown'
  }
  switch ($out.Status) {
    'clean' { Say 'TradeDesk stopped cleanly (the desk reported every shutdown step done):' 'Green'; foreach ($l in $out.Lines) { Say ('  ' + $l) 'Green' } }
    'errors' { Say 'TradeDesk stopped WITH ERRORS: recordings and Rithmic bridge logout are NOT confirmed:' 'Red'; foreach ($l in $out.Lines) { Say ('  ' + $l) 'Red' } }
    default { Say ('TradeDesk exited, but its shutdown outcome is unknown (' + ($out.Lines -join '; ') + '): recording flush and Rithmic bridge logout are NOT confirmed. See the desk log.') 'Yellow' }
  }
  return $out.Status
}
# Platform verbs (docs/DEFINITIONS.md#platform-final): node scripts under scripts\desk; their exit code is returned.
function Invoke-DeskScript([string]$Script, [string[]]$ScriptArgs) {
  $node = Find-Node
  # The script's lines go to the console (Write-Host), so the function returns only the exit code (for "exit").
  Push-Location $Repo; try { & $node (Join-Path (Join-Path (Join-Path $Repo 'scripts') 'desk') $Script) @ScriptArgs 2>&1 | ForEach-Object { Write-Host "$_" }; $code = $LASTEXITCODE } finally { Pop-Location }
  return [int]$code
}
function Get-PlatformArgs([string]$Verb, [string[]]$Words) {
  $words = @($Words | Where-Object { $_ })
  switch ($Verb) {
    'backup' {
      if (-not $words.Count) { throw 'Name the backup folder: TradeDesk.cmd backup <folder> [with-recordings] (there is no default folder).' }
      $a = @('backup', $words[0], '--runtime', $Runtime); if ($words -contains 'with-recordings') { $a += '--include-recordings' }; return $a
    }
    'backup-verify' { if (-not $words.Count) { throw 'Name the backup: TradeDesk.cmd backup-verify <backup folder>' }; return @('backup-verify', $words[0]) }
    'restore' {
      if (-not $words.Count) { throw 'Name the backup: TradeDesk.cmd restore <backup folder> [exact]' }
      $a = @('restore', $words[0], '--runtime', $Runtime, '--port', "$Port"); if ($words -contains 'exact') { $a += '--exact' }; return $a
    }
    'provenance' { $a = @('--runtime', $Runtime); foreach ($w in $words) { if ($w -eq 'view') { $a += '--view' } elseif ($w -eq 'rehash') { $a += '--rehash' } else { $a += $w } }; return $a }
    'em-calibration' { return @('--runtime', $Runtime) }
  }
}
function New-Shortcut {
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'TradeDesk.lnk'))
  $lnk.TargetPath = Join-Path $Repo 'TradeDesk.cmd'; $lnk.WorkingDirectory = $Repo; $lnk.WindowStyle = 7
  $lnk.IconLocation = "$env:SystemRoot\System32\SHELL32.dll,40"; $lnk.Description = 'TradeDesk trading desk'
  $lnk.Save(); Say 'Desktop shortcut created: TradeDesk' 'Green'
}

try {
  switch ($Action) {
    'start' { Start-Desk }
    'stop' { $outcome = Stop-Desk; if ($outcome -eq 'errors' -or $outcome -eq 'unknown') { exit 2 } }
    'status' {
      $h = Get-DeskHealth; $sup = Get-SupervisorState
      if ($h -and $h.desk) { Say "Running at $Base (pid $($h.pid))" 'Green' } else { Say 'Not running.' }
      foreach ($l in (Format-SupervisorStatus $sup)) { Say $l $(if ($sup -and ("$($sup.state)" -eq 'gave-up' -or @($sup.restarts).Count)) { 'Yellow' } else { 'Gray' }) }
    }
    'login' { if (-not (Ensure-Bridge)) { throw 'Bridge unavailable' }; & $Bridge --store-credentials }
    'forget-login' { & $Bridge --forget-credentials }
    'schwab-login' { Ensure-CredStore; & (Find-Node) (Join-Path $Repo 'scripts\desk\schwab-login.mjs') }
    'alpaca-keys' { Ensure-CredStore; & (Find-Node) (Join-Path $Repo 'scripts\desk\alpaca-keys.mjs') @Rest }
    'shortcut' { New-Shortcut }
    'backup' { exit (Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'backup' $Rest)) }
    'backup-verify' { exit (Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'backup-verify' $Rest)) }
    'restore' {
      $h = Get-DeskHealth; if ($h) { throw 'The desk is running: stop it first (TradeDesk.cmd stop), then restore. Nothing was restored.' }
      exit (Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'restore' $Rest))
    }
    'provenance' { exit (Invoke-DeskScript 'provenance.mjs' (Get-PlatformArgs 'provenance' $Rest)) }
    'em-calibration' { exit (Invoke-DeskScript 'em-calibration.mjs' (Get-PlatformArgs 'em-calibration' $Rest)) }
    'rebuild' { $node = Find-Node; Ensure-Dependencies $node -Force; Ensure-UiBuild $node -Force; Ensure-Bridge -Force | Out-Null; if (Test-Path $CredStore) { Remove-Item $CredStore }; Ensure-CredStore; Say 'Rebuild complete.' 'Green' }
    default { Say "Unknown action '$Action'. Use: start | stop | status | login | forget-login | shortcut | rebuild | backup <folder> | backup-verify <backup> | restore <backup> | provenance | em-calibration" 'Yellow' }
  }
} catch {
  Say ('TradeDesk: ' + $_.Exception.Message) 'Red'
  if ($Action -eq 'start') { Read-Host 'Press Enter to close' | Out-Null }
  exit 1
}
