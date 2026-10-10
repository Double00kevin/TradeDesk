# Default is preview only. -Connect is a future operator action after separate approval.
# Inherit environment untouched; no values read/printed, filter, deadline or supervisor.
#requires -Version 5.1
param([switch]$Connect)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$baseline = Join-Path $repoRoot 'runtime/rithmic-baseline'
$bin = Join-Path $baseline 'conformance-connection/bin'
$manifest = Get-Content -LiteralPath (Join-Path $baseline 'conformance-connection/build-manifest.json') -Raw | ConvertFrom-Json
$expected = @('ConformanceConnection.exe','ConformanceConnection.exe.config','rapiplus.dll')
if ($manifest.files.Count -ne 3) { throw 'Unexpected build manifest.' }
foreach ($name in $expected) {
    $row = @($manifest.files | Where-Object { $_.name -eq $name })
    if ($row.Count -ne 1 -or (Get-FileHash -LiteralPath (Join-Path $bin $name)).Hash.ToLowerInvariant() -ne $row[0].sha256) { throw 'Application/config/SDK hash mismatch.' }
}
if ((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'ConformanceConnection.cs')).Hash.ToLowerInvariant() -ne $manifest.sourceSha256) { throw 'Built source changed; stop for review.' }
Write-Output 'Rithmic Test / Orangeburg; kehi:TradeDesk.RithmicBridge / 0.1.0; TradingSystem only (login_agent_opc).'
Write-Output 'No MD login/subscriptions, account selection or order calls. Inherited environment untouched; no values inspected.'
Write-Output 'Separate approval required to connect. SDK raw logs can contain secrets/session details; no log sharing is authorized.'
if (!$Connect) { Write-Output 'PREVIEW ONLY: no application execution, credential input, SDK construction or run directory.'; return }
Write-Warning 'This invokes a credentialed Test TS connection. Credentials are hidden console input in the application, never argv. Keep raw SDK logs and console private. No timeout/retry/supervisor; Ctrl+C requests logout/shutdown; forced exit is not logout proof.'
$run = Join-Path $baseline ('conformance-connection/runs/' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
foreach ($name in $expected) {
    Copy-Item -LiteralPath (Join-Path $bin $name) -Destination (Join-Path $run $name)
    $row = @($manifest.files | Where-Object { $_.name -eq $name })
    if ((Get-FileHash -LiteralPath (Join-Path $run $name)).Hash.ToLowerInvariant() -ne $row[0].sha256) { throw 'Run copy verification failed; retained, nothing started.' }
}
Write-Output ('Private raw SDK logs will remain in: ' + $run.Replace('\','/'))
Push-Location -LiteralPath $run
try {
    & (Join-Path $run 'ConformanceConnection.exe') --connect
    $connectionExit = $LASTEXITCODE
} finally { Pop-Location }
if ($connectionExit -ne 0) { throw 'Connection application failed or cleanup incomplete; retain evidence and stop. No automatic alternate-network run.' }
Write-Output 'Application exited; inspect connection alerts and cleanup messages. Exit0 does not establish login or conformance approval.'
