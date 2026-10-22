# Offline regression (batch fix/launcher-supervision, finding of October 22): the launcher's side of supervision.
#  * Format-SupervisorStatus / Get-SupervisorState: what "TradeDesk.cmd status" says about restarts (hand-written states).
#  * End to end with the REAL supervisor and hub: a scratch desk (random port 20000-39999, temporary desk runtime,
#    TRADEDESK_DESK_AUTOCONNECT=0: no source, bridge or provider starts) is started by scripts/desk/supervisor.mjs; its
#    hub is killed from outside (Stop-Process -Force: TerminateProcess on Windows, like Task Manager) and must come back
#    by itself; the real Stop-Desk then stops it cleanly and the supervisor does NOT restart it; a stop during the restart
#    wait cancels the restart; server.log of the killed hub is kept under a timestamped name.
# The user's desk, its port 8740 and its runtime are never touched. Runs on Windows PowerShell 5.1 and PowerShell 7.
param([string]$Launcher = (Join-Path (Join-Path (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts') 'desk') 'TradeDesk.ps1'))
$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Launcher syntax errors' }
foreach ($name in 'Get-DeskHealth', 'Read-ShutdownResult', 'Stop-Desk', 'Get-SupervisorState', 'Format-Clock', 'Format-SupervisorStatus', 'Write-StopRequest', 'Clear-StopRequest') {
  $fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
  if (-not $fn) { throw "$name missing from the launcher" }
  Invoke-Expression $fn.Extent.Text
}
$script:said = @()
function Say([string]$text, [string]$color = 'Gray') { $script:said += "[$color] $text" }
$script:passed = 0
function Check($name, $got, $expected) { if ($got -ne $expected) { throw "$name FAILED: expected '$expected', got '$got'" }; $script:passed++; Write-Output ('PASS: ' + $name) }
function Like($name, $got, $pattern) { if ("$got" -notmatch $pattern) { throw "$name FAILED: '$got' does not match '$pattern'" }; $script:passed++; Write-Output ('PASS: ' + $name) }
$cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if (-not $cmd) { $cmd = Get-Command node }
$node = $cmd.Source
$work = Join-Path ([IO.Path]::GetTempPath()) ('td-launcher-sup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
function Wait-Until([scriptblock]$cond, [int]$seconds = 40) { for ($i = 0; $i -lt $seconds * 5; $i++) { $v = & $cond; if ($v) { return $v }; Start-Sleep -Milliseconds 200 }; return $null }
try {
  # ---- status lines from hand-written supervisor states ---------------------------------------------------------------
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Check 'no state' ((Format-SupervisorStatus $null) -join '|') 'Supervision: no supervisor state (started before automatic restarts existed, or never started).'
  $s = [pscustomobject]@{ state = 'running'; Alive = $true; heapMb = 2560; perHour = 5; restarts = @() }
  Check 'running, no restarts' ((Format-SupervisorStatus $s $now) -join '|') 'Supervision: on (hub heap limit 2560 MB); 0 restart(s) in the last hour, 0 since this start.'
  $r1 = [pscustomobject]@{ exitedAtMs = $now - 7200000; code = 1; signal = $null; report = $null; restarted = $true; last = [pscustomobject]@{ heapUsed = 1500MB; rss = 2600MB } }
  $r2 = [pscustomobject]@{ exitedAtMs = $now - 60000; code = 134; signal = $null; report = 'runtime/desk/crash/report.20261022.020537.4242.0.001.json'; restarted = $true; last = $null }
  $s.restarts = @($r1, $r2)
  $lines = Format-SupervisorStatus $s $now
  Check 'running with restarts: counts the last hour and the whole run' $lines[0] 'Supervision: on (hub heap limit 2560 MB); 1 restart(s) in the last hour, 2 since this start.'
  Like 'restart line: exit code, memory, report' $lines[1] '^  unexpected exit at \d\d:\d\d: exit code 1; last heap 1500 MB, RSS 2600 MB; report: none written; restarted$'
  Like 'restart line: the crash report named' $lines[2] 'report: runtime/desk/crash/report\.20261022\.020537\.4242\.0\.001\.json; restarted$'
  $g = [pscustomobject]@{ state = 'gave-up'; Alive = $false; heapMb = 2560; perHour = 5; restarts = @([pscustomobject]@{ exitedAtMs = $now; code = 1; restarted = $false }) }
  $gl = Format-SupervisorStatus $g $now
  Like 'gave up: said plainly' $gl[0] '^Supervision: STOPPED RESTARTING after more than 5 unexpected exits within an hour'
  Like 'gave up: the last exit was not restarted' $gl[1] 'NOT restarted$'
  Check 'supervisor process gone' ((Format-SupervisorStatus ([pscustomobject]@{ state = 'running'; Alive = $false; restarts = @() }) $now) -join '') 'Supervision: the supervisor is not running (no automatic restart until the next start).'
  $f = Join-Path $work 'supervisor.json'
  Set-Content -LiteralPath $f -Encoding ascii -Value ('{"version":1,"supervisorPid":' + $PID + ',"state":"running","restarts":[]}')
  Check 'state file read; this process is alive' (Get-SupervisorState $f).Alive $true
  Set-Content -LiteralPath $f -Encoding ascii -Value '{"version":1,"supervisorPid":2147483000,"state":"running","restarts":[]}'
  Check 'a dead supervisor pid: not alive' (Get-SupervisorState $f).Alive $false
  Set-Content -LiteralPath $f -Encoding ascii -Value '{ broken'
  Check 'unreadable state: none' ($null -eq (Get-SupervisorState $f)) $true

  # ---- the real supervisor and hub ---------------------------------------------------------------------------------
  function Start-Scratch {
    $rt = Join-Path $work ('hub-' + [guid]::NewGuid().ToString('N')); $dd = Join-Path $rt 'desk'; New-Item -ItemType Directory -Force -Path $dd | Out-Null
    do { $port = Get-Random -Minimum 20000 -Maximum 40000 } while ($port -eq 8740 -or $port -eq 8741)
    $saved = @{ P = $env:TRADEDESK_PORT; R = $env:TRADEDESK_DESK_RUNTIME; A = $env:TRADEDESK_DESK_AUTOCONNECT; D = $env:TRADEDESK_SUPERVISOR_DESK_DIR }
    $env:TRADEDESK_PORT = "$port"; $env:TRADEDESK_DESK_RUNTIME = $rt; $env:TRADEDESK_DESK_AUTOCONNECT = '0'; $env:TRADEDESK_SUPERVISOR_DESK_DIR = $dd
    $p = Start-Process -FilePath $node -ArgumentList (Join-Path (Join-Path 'scripts' 'desk') 'supervisor.mjs') -WorkingDirectory $Repo -PassThru -NoNewWindow -RedirectStandardError (Join-Path $rt 'supervisor.err')
    $null = $p.Handle
    $env:TRADEDESK_PORT = $saved.P; $env:TRADEDESK_DESK_RUNTIME = $saved.R; $env:TRADEDESK_DESK_AUTOCONNECT = $saved.A; $env:TRADEDESK_SUPERVISOR_DESK_DIR = $saved.D
    $script:Base = "http://127.0.0.1:$port"; $script:DeskDir = $dd
    $h = Wait-Until { $x = Get-DeskHealth; if ($x -and $x.desk) { $x } }
    if (-not $h) { throw "scratch desk did not start: $(Get-Content (Join-Path $dd 'launcher.log') -Raw -ErrorAction SilentlyContinue) $(Get-Content (Join-Path $dd 'server.err.log') -Raw -ErrorAction SilentlyContinue)" }
    return [pscustomobject]@{ Process = $p; Health = $h; Dir = $dd }
  }
  $a = Start-Scratch
  try {
    $pid1 = [int]$a.Health.pid
    Check 'server.pid is the hub (written by the supervisor)' ([int](Get-Content (Join-Path $a.Dir 'server.pid'))) $pid1
    Stop-Process -Id $pid1 -Force # Task Manager / taskkill /F
    $h2 = Wait-Until { $x = Get-DeskHealth; if ($x -and $x.desk -and [int]$x.pid -ne $pid1) { $x } }
    Check 'killed hub: back by itself' ([bool]$h2) $true
    $log = Get-Content (Join-Path $a.Dir 'launcher.log') -Raw
    Like 'launcher.log: the unexpected exit, its figures and report' $log ('hub pid ' + $pid1 + ' EXITED UNEXPECTEDLY at \d\d:\d\d:\d\d: .*last hub figures \(\d\d:\d\d:\d\d\): heap [\d,]+ MB, RSS [\d,]+ MB.*; crash report: none written')
    Like 'launcher.log: restart after 5 s' $log 'restarting the hub in 5 s \(restart 1 of at most 5 this hour\)'
    $kept = @(Get-ChildItem -LiteralPath $a.Dir -Filter 'server.*.log' | Where-Object { $_.Name -match '^server\.\d{8}-\d{6}\.log$' })
    Check 'the killed hub''s server.log is kept' $kept.Count 1
    Like 'and it is the killed hub''s' (Get-Content -LiteralPath $kept[0].FullName -Raw) ('PID ' + $pid1 + '; desk ready')
    $script:said = @()
    $st = Stop-Desk -WaitMs 250 -Tries 120
    Check 'Stop-Desk after a restart: clean' $st 'clean'
    Check 'supervisor exits after a requested stop' ($a.Process.WaitForExit(15000)) $true
    Check 'supervisor exit code 0' $a.Process.ExitCode 0
    Start-Sleep -Milliseconds 7000 # longer than the first restart delay: nothing comes back
    Check 'no restart after the requested stop' ($null -eq (Get-DeskHealth)) $true
    $sup = Get-SupervisorState (Join-Path $a.Dir 'supervisor.json')
    Check 'state: stopped' "$($sup.state)" 'stopped'
    Check 'state: one restart recorded' @($sup.restarts).Count 1
    Like 'status lines name it' ((Format-SupervisorStatus $sup) -join '|') 'unexpected exit at \d\d:\d\d: (exit code 1|signal SIGKILL)'
  } finally { if (-not $a.Process.HasExited) { Stop-Process -Id $a.Process.Id -Force }; $h = Get-DeskHealth; if ($h) { Stop-Process -Id ([int]$h.pid) -Force -ErrorAction SilentlyContinue } }

  $b = Start-Scratch
  try {
    Stop-Process -Id ([int]$b.Health.pid) -Force
    $w = Wait-Until { $x = Get-SupervisorState (Join-Path $b.Dir 'supervisor.json'); if ($x -and "$($x.state)" -eq 'restarting') { $x } } 10
    Check 'supervisor waits to restart' ([bool]$w) $true
    $script:said = @()
    $st = Stop-Desk -WaitMs 250 -Tries 20
    Check 'stop during the restart wait: not running' $st 'not-running'
    Like 'it says the restart is cancelled' ($script:said -join '|') 'the restart is cancelled and the desk is stopped'
    Check 'supervisor exits' ($b.Process.WaitForExit(10000)) $true
    Start-Sleep -Milliseconds 6000
    Check 'nothing restarted' ($null -eq (Get-DeskHealth)) $true
  } finally { if (-not $b.Process.HasExited) { Stop-Process -Id $b.Process.Id -Force }; $h = Get-DeskHealth; if ($h) { Stop-Process -Id ([int]$h.pid) -Force -ErrorAction SilentlyContinue } }
} finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
Write-Output "$($script:passed)/$($script:passed) offline launcher supervision checks passed."
