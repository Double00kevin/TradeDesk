# Phase2 exposes usage only; credentialed/order execution requires later approval.
# No environment filtering, SDK environment overrides, deadlines or supervisor.
#requires -Version 5.1
param([switch]$UsageOnly)
$ErrorActionPreference = 'Stop'
if (!$UsageOnly) { throw 'Phase2 stop: provider/order execution is not implemented or authorized. Use -UsageOnly for the inspected offline path.' }
$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$baseline = Join-Path $repoRoot 'runtime/rithmic-baseline'
$bin = Join-Path $baseline 'sampleorder/bin'
$manifest = Get-Content -LiteralPath (Join-Path $baseline 'sampleorder/build-manifest.json') -Raw | ConvertFrom-Json
foreach ($row in $manifest.files) {
    if ((Get-FileHash -LiteralPath (Join-Path $bin $row.name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $row.sha256) { throw 'Baseline executable/configuration/SDK hash mismatch.' }
}
$source = Join-Path $baseline 'vendor/13.7.0.0/samples/SamplesPlus.NET_src/SampleOrder.cs'
if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'bb6dc41cde80c81bb3d6c1ca2885872d42297e17850d6fbc3800fb366d64d6d9') { throw 'Inspected no-argument source changed.' }
if (Get-ChildItem -LiteralPath $bin -Filter 'so.log*') { throw 'Unexpected existing SDK log in usage-only baseline; no execution.' }
Push-Location -LiteralPath $bin
try {
    # Vendor Main returns on args.Length < 5 before callbacks/REngine/login/orders.
    # Ordinary native invocation, inherited environment, zero arguments, EXE CWD.
    $usage = @(& (Join-Path $bin 'SampleOrder.NET.exe') 2>&1)
    $sampleExit = $LASTEXITCODE
} finally { Pop-Location }
if ($sampleExit -ne 0 -or $usage.Count -ne 1 -or [string]$usage[0] -ne 'SampleOrder user password exchange symbol [B|S]') { throw 'Unexpected usage-only result; captured output withheld.' }
if (Get-ChildItem -LiteralPath $bin -Filter 'so.log*') { throw 'Unexpected SDK log from usage-only execution; preserve locally and stop.' }
Write-Output 'SampleOrder user password exchange symbol [B|S]'
Write-Output 'Usage-only exit0; no so.log created. Provider/order execution remains unavailable.'
