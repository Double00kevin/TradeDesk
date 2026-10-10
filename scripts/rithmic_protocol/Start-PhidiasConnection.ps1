[CmdletBinding()]
param(
    [switch]$Connect,
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
if ($Connect -and $Check) { throw 'Choose -Check or -Connect, not both.' }
$Python = 'C:/Users/doubl/AppData/Local/Programs/Python/Python312/python.exe'
$Entry = Join-Path $PSScriptRoot 'connection.py'
if (-not (Test-Path -LiteralPath $Python -PathType Leaf)) { throw 'Verified independent Python 3.12 interpreter is missing.' }
if (-not (Test-Path -LiteralPath $Entry -PathType Leaf)) { throw 'TradeDesk connection entrypoint is missing.' }
$Mode = @()
if ($Connect) {
    Write-Warning 'Credentialed Phidias ticker/history connection; zero orders. Requires separate execution approval. Keep credentials/terminal private; another session using this login may be evicted.'
    $Mode = @('--connect')
} elseif ($Check) {
    $Mode = @('--check')
}
# Isolated imports; no V2/V3 paths, environment enumeration, registry/policy
# override, credential argv, dependencies installed, CWD mutation or supervisor.
& $Python -I -B $Entry @Mode
if ($LASTEXITCODE -ne 0) { throw ('Connection launcher exit ' + $LASTEXITCODE + '; see public stage/type evidence. No automatic retry.') }
