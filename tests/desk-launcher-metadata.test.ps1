# Offline regression: extract only Newest; never invoke launcher/provider/process actions.
param([string]$Launcher = (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\desk\TradeDesk.ps1'))
$ErrorActionPreference = 'Stop'
$taskTokens = $null; $taskErrors = $null
$taskAst = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$taskTokens, [ref]$taskErrors)
if ($taskErrors.Count) { throw 'Launcher syntax errors' }
$taskFunction = $taskAst.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Newest' }, $true)
if (-not $taskFunction) { throw 'Newest missing' }
Invoke-Expression $taskFunction.Extent.Text
$taskRepo = Split-Path $PSScriptRoot -Parent
$taskRoot = Join-Path $taskRepo ('runtime\launcher-newest-tests-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path (Join-Path $taskRoot 'nested') -Force | Out-Null
$taskFiles = @('desk.html','nested\desk.html','desk[check].html')
foreach ($taskFile in $taskFiles) { Set-Content -LiteralPath (Join-Path $taskRoot $taskFile) -Value 'offline fixture' }
$taskEarly = [datetime]'2026-10-01T12:00:00'
$taskMiddle = [datetime]'2026-10-02T12:00:00'
$taskLate = [datetime]'2026-10-03T12:00:00'
(Get-Item -LiteralPath (Join-Path $taskRoot 'desk.html')).LastWriteTime = $taskEarly
(Get-Item -LiteralPath (Join-Path $taskRoot 'desk[check].html')).LastWriteTime = $taskMiddle
(Get-Item -LiteralPath (Join-Path $taskRoot 'nested\desk.html')).LastWriteTime = $taskLate
function Check($name, $got, $expected) {
  if ($got -ne $expected) { throw "$name FAILED: expected $expected, got $got" }
  Write-Output ("PASS: " + $name)
}
Check 'a file checks only that file, ignoring nested namesakes' (Newest @((Join-Path $taskRoot 'desk.html'))) $taskEarly
Check 'directory includes descendants' (Newest @((Join-Path $taskRoot 'nested'))) $taskLate
Check 'literal bracketed filename works' (Newest @((Join-Path $taskRoot 'desk[check].html'))) $taskMiddle
Check 'multiple explicit files use their newest time' (Newest @((Join-Path $taskRoot 'desk.html'),(Join-Path $taskRoot 'desk[check].html'))) $taskMiddle
Check 'missing path returns minimum time' (Newest @((Join-Path $taskRoot 'missing.html'))) ([datetime]::MinValue)
Write-Output '5/5 offline launcher metadata checks passed. Fixture retained under ignored runtime.'

