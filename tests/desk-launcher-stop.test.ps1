# Offline regression (GPT FIX7 review): the launcher's stop reports the desk's ACTUAL shutdown outcome - clean, with
# errors, or unknown - and never claims flushed recordings or a bridge logout because the desk merely went away.
# Extracts Get-DeskHealth, Read-ShutdownResult and Stop-Desk from the launcher. For the hand-off cases it starts its OWN
# scratch hub (random port 20000-39999, temporary desk runtime, TRADEDESK_DESK_AUTOCONNECT=0, so no source, bridge or
# provider starts; optional test-only fault preload) and stops it through the real Stop-Desk. The user's desk, its
# port 8740 and its runtime are never touched.
param([string]$Launcher = (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\desk\TradeDesk.ps1'))
$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Launcher syntax errors' }
foreach ($name in 'Get-DeskHealth', 'Read-ShutdownResult', 'Stop-Desk') {
  $fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
  if (-not $fn) { throw "$name missing from the launcher" }
  Invoke-Expression $fn.Extent.Text
}
$script:said = @()
function Say([string]$text, [string]$color = 'Gray') { $script:said += "[$color] $text" }
$script:passed = 0
function Check($name, $got, $expected) { if ($got -ne $expected) { throw "$name FAILED: expected '$expected', got '$got'" }; $script:passed++; Write-Output ('PASS: ' + $name) }
function Has($pattern) { return [bool](@($script:said | Where-Object { $_ -match $pattern }).Count) }
$node = (Get-Command node.exe).Source
$work = Join-Path ([IO.Path]::GetTempPath()) ('td-launcher-stop-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
try {
  # ---- Read-ShutdownResult on hand-written results ------------------------------------------------------------------
  $f = Join-Path $work 'shutdown-result.json'
  Check 'no result: unknown' (Read-ShutdownResult $f 'req-a-000001' 11).Status 'unknown'
  Set-Content -LiteralPath $f -Value '{ not json' -Encoding ascii
  Check 'unreadable result: unknown' (Read-ShutdownResult $f 'req-a-000001' 11).Status 'unknown'
  $clean = '{"version":1,"requestId":"req-a-000001","pid":11,"startedAt":"t","state":"stopped","ok":true,"errors":[],"report":{"replays":{"open":1,"checkpointsWritten":1},"closes":0,"recorder":{"state":"closed","failuresDuringClose":0,"failuresTotal":0,"lastError":null},"sources":{"rithmic":"bridge exited (code 0) after its unsubscribe/logout/shutdown calls returned","sim":"stopped"}},"finishedAt":"t"}'
  Set-Content -LiteralPath $f -Value $clean -Encoding ascii
  $r = Read-ShutdownResult $f 'req-a-000001' 11
  Check 'matching clean result: clean' $r.Status 'clean'
  Check 'clean lines name the recorder, checkpoints and the bridge report' ($r.Lines -join ' | ') 'recorder closed | replay checkpoints written: 1 of 1 | rithmic: bridge exited (code 0) after its unsubscribe/logout/shutdown calls returned | sim: stopped'
  Check 'a stale result (other request id): unknown' (Read-ShutdownResult $f 'req-b-000002' 11).Status 'unknown'
  Check 'a stale result (same id, other pid): unknown' (Read-ShutdownResult $f 'req-a-000001' 12).Status 'unknown'
  Check 'no request id: unknown' (Read-ShutdownResult $f '' 11).Status 'unknown'
  Set-Content -LiteralPath $f -Value '{"version":1,"requestId":"req-a-000001","pid":11,"startedAt":"t","state":"stopping"}' -Encoding ascii
  $r = Read-ShutdownResult $f 'req-a-000001' 11
  Check 'began stopping, no result: unknown' $r.Status 'unknown'
  Check 'it says so' ($r.Lines -join '') 'the desk began stopping but recorded no result'
  Set-Content -LiteralPath $f -Value '{"version":1,"requestId":"req-a-000001","pid":11,"state":"stopped","ok":false,"errors":["recorder close: 1 recording write(s) failed while closing (last: write a EIO)","source rithmic stop: bridge logout not confirmed: exit code 0 (last bridge report: none)"],"report":null}' -Encoding ascii
  $r = Read-ShutdownResult $f 'req-a-000001' 11
  Check 'errors: errors' $r.Status 'errors'
  Check 'every error is listed' $r.Lines.Count 2

  # ---- GPT FIX8 review: a running Close that fails while shutdown persists another replay -------------------------
  # The real desk (public requests), stopDeskRecorded and result file, produced by tests\helpers\lost-close-scenario.mjs
  # (no process other than that node run; temporary files only), then read by the real Read-ShutdownResult.
  foreach ($v in 'list-before', 'list-during', 'checkpoint-before', 'checkpoint-during', 'success-before', 'success-during') {
    $dir = Join-Path $work ('lost-close-' + $v); New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $id = 'req-' + [guid]::NewGuid().ToString()
    $s = (& $node (Join-Path $Repo 'tests\helpers\lost-close-scenario.mjs') $v $dir $id | Out-String) | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw "lost-close scenario $v failed (exit $LASTEXITCODE)" }
    $r = Read-ShutdownResult (Join-Path $dir 'shutdown-result.json') $id ([int]$s.pid)
    if ($v -like 'success-*') {
      Check "lost Close ${v}: clean" $r.Status 'clean'
    } else {
      Check "lost Close ${v}: errors (not clean)" $r.Status 'errors'
      $want = if ($v -like 'list-*') { '^running replay close: replay replay-\d+ saved entry not removed: Replay sessions could not be saved \(EIO\)$' } else { '^running replay close: replay replay-\d+ checkpoint not removed \((EISDIR|EPERM)\)$' }
      Check "lost Close ${v}: the launcher lists the Close failure" ([bool](@($r.Lines | Where-Object { $_ -match $want }).Count -eq 1)) $true
    }
  }

  # ---- Hand-off through a scratch hub and the real Stop-Desk ------------------------------------------------------
  function Run-Case([string]$fault, [scriptblock]$before) {
    $rt = Join-Path $work ('hub-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force -Path $rt | Out-Null
    do { $port = Get-Random -Minimum 20000 -Maximum 40000 } while ($port -eq 8740 -or $port -eq 8741)
    $saved = @{ P = $env:TRADEDESK_PORT; R = $env:TRADEDESK_DESK_RUNTIME; A = $env:TRADEDESK_DESK_AUTOCONNECT; F = $env:TRADEDESK_TEST_SHUTDOWN_FAULT }
    $env:TRADEDESK_PORT = "$port"; $env:TRADEDESK_DESK_RUNTIME = $rt; $env:TRADEDESK_DESK_AUTOCONNECT = '0'; $env:TRADEDESK_TEST_SHUTDOWN_FAULT = $fault
    $nodeArgs = @(); if ($fault) { $nodeArgs += '--import'; $nodeArgs += ([Uri](Join-Path $Repo 'tests\helpers\shutdown-faults.mjs')).AbsoluteUri }; $nodeArgs += 'server/hub.mjs'
    $p = Start-Process -FilePath $node -ArgumentList $nodeArgs -WorkingDirectory $Repo -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $rt 'hub.out') -RedirectStandardError (Join-Path $rt 'hub.err')
    $null = $p.Handle
    $env:TRADEDESK_PORT = $saved.P; $env:TRADEDESK_DESK_RUNTIME = $saved.R; $env:TRADEDESK_DESK_AUTOCONNECT = $saved.A; $env:TRADEDESK_TEST_SHUTDOWN_FAULT = $saved.F
    try {
      $script:Base = "http://127.0.0.1:$port"; $script:DeskDir = Join-Path $rt 'desk'
      for ($i = 0; $i -lt 300; $i++) { $h = Get-DeskHealth; if ($h -and $h.desk) { break }; Start-Sleep -Milliseconds 100 }
      if (-not ($h -and $h.desk)) { throw "scratch hub did not start: $(Get-Content (Join-Path $rt 'hub.err') -Raw)" }
      if ($before) { & $before $script:DeskDir }
      $script:said = @()
      $status = Stop-Desk -WaitMs 250 -Tries 120
      if (-not $p.WaitForExit(30000)) { throw 'scratch hub did not exit' }
      return [pscustomobject]@{ Status = $status; Exit = $p.ExitCode; Said = $script:said }
    } finally { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force } }
  }
  $c = Run-Case '' $null
  Check 'clean stop: clean' $c.Status 'clean'
  Check 'clean stop: hub exit code 0' $c.Exit 0
  Check 'clean stop: says the desk reported every step' (Has '^\[Green\] TradeDesk stopped cleanly') $true
  Check 'clean stop: recorder closed is reported' (Has 'recorder closed') $true
  Check 'clean stop: the bridge was not running (no logout claimed)' (Has 'rithmic: bridge was not running') $true
  Check 'clean stop: no "logged out" claim' (Has 'logged out') $false
  $c = Run-Case 'recorder' $null
  Check 'recorder failure: errors' $c.Status 'errors'
  Check 'recorder failure: hub exit code 1' $c.Exit 1
  Check 'recorder failure: named' (Has '^\[Red\]   recorder close: 1 recording write\(s\) failed while closing') $true
  Check 'recorder failure: no clean claim' (Has 'stopped cleanly') $false
  $c = Run-Case 'source' $null
  Check 'source failure: errors' $c.Status 'errors'
  Check 'source failure: named' (Has '^\[Red\]   source sim stop: simulated source stop failure') $true
  $c = Run-Case 'result-write' { param($dir) Set-Content -LiteralPath (Join-Path $dir 'shutdown-result.json') -Encoding ascii -Value '{"version":1,"requestId":"old-run-00000001","pid":1,"startedAt":"earlier","state":"stopped","ok":true,"errors":[],"report":null,"finishedAt":"earlier"}' }
  Check 'stale clean result, current one not written: unknown' $c.Status 'unknown'
  Check 'stale: says it is from an earlier stop' (Has 'from an earlier stop \(request old-run-00000001, pid 1\)') $true
  Check 'stale: no clean claim' (Has 'stopped cleanly') $false
  $c = Run-Case '' { param($dir) New-Item -ItemType Directory -Force -Path (Join-Path $dir 'shutdown-result.json') | Out-Null }
  Check 'result unavailable: unknown' $c.Status 'unknown'
  Check 'unavailable: flush and logout not confirmed' (Has 'NOT confirmed') $true
  Check 'unavailable: hub still exits 0 (its desk stop succeeded)' $c.Exit 0
} finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
Write-Output "$($script:passed)/$($script:passed) offline launcher stop checks passed."
