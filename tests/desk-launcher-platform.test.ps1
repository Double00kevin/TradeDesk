# Offline regression (batch feat/platform-final; docs/DEFINITIONS.md#platform-final): the launcher's backup, backup-verify,
# restore, provenance and em-calibration verbs. The argument mapping is checked by hand, then a real backup and restore run
# through the launcher's own Invoke-DeskScript on a temporary runtime (the user's runtime and port are never touched).
# Runs on Windows PowerShell 5.1 and PowerShell 7.
param([string]$Launcher = (Join-Path (Join-Path (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts') 'desk') 'TradeDesk.ps1'))
$ErrorActionPreference = 'Stop'
$Repo = Split-Path $PSScriptRoot -Parent
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Launcher syntax errors' }
foreach ($name in 'Get-PlatformArgs', 'Invoke-DeskScript') {
  $fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
  if (-not $fn) { throw "$name missing from the launcher" }
  Invoke-Expression $fn.Extent.Text
}
$script:passed = 0
function Check($name, $got, $expected) { if ("$got" -ne "$expected") { throw "$name FAILED: expected '$expected', got '$got'" }; $script:passed++; Write-Output ('PASS: ' + $name) }
$cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if (-not $cmd) { $cmd = Get-Command node }
$nodePath = $cmd.Source
function Find-Node { return $nodePath }
$work = Join-Path ([IO.Path]::GetTempPath()) ('td-launcher-platform-' + [guid]::NewGuid().ToString('N'))
$Runtime = Join-Path $work 'runtime'; $Port = 1
try {
  # Argument mapping (no default backup folder; plain words for the options).
  $threw = $false; try { Get-PlatformArgs 'backup' @() | Out-Null } catch { $threw = $_.Exception.Message -match 'no default folder' }
  Check 'backup without a folder is refused' $threw $true
  Check 'backup args' ((Get-PlatformArgs 'backup' @('D:\Backups')) -join ' ') "backup D:\Backups --runtime $Runtime"
  Check 'backup with recordings' ((Get-PlatformArgs 'backup' @('D:\Backups', 'with-recordings')) -join ' ') "backup D:\Backups --runtime $Runtime --include-recordings"
  Check 'restore args' ((Get-PlatformArgs 'restore' @('D:\B\x', 'exact')) -join ' ') "restore D:\B\x --runtime $Runtime --port 1 --exact"
  Check 'provenance view' ((Get-PlatformArgs 'provenance' @('view')) -join ' ') "--runtime $Runtime --view"
  Check 'provenance day' ((Get-PlatformArgs 'provenance' @('2026-10-22', 'rehash')) -join ' ') "--runtime $Runtime 2026-10-22 --rehash"
  # End to end on a temporary runtime.
  New-Item -ItemType Directory -Force -Path (Join-Path $Runtime 'desk\workspaces') | Out-Null
  Set-Content -LiteralPath (Join-Path $Runtime 'desk\settings.json') -Value '{"a":1}' -NoNewline
  Set-Content -LiteralPath (Join-Path $Runtime 'desk\workspaces\W.json') -Value '{"v":3}' -NoNewline
  Set-Content -LiteralPath (Join-Path $Runtime 'desk\control.token') -Value 'secret' -NoNewline
  $target = Join-Path $work 'backups'; New-Item -ItemType Directory -Force -Path $target | Out-Null
  $out = Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'backup' @($target)) 6>$null
  Check 'Invoke-DeskScript returns only the exit code' (@($out).Count) 1
  Check 'backup exit code' $out 0
  $dir = (Get-ChildItem -LiteralPath $target -Directory | Select-Object -First 1).FullName
  $manifest = Get-Content -LiteralPath (Join-Path $dir 'manifest.json') -Raw | ConvertFrom-Json
  Check 'backup holds the two desk-state files' (@($manifest.files).Count) 2
  Check 'the control token is not backed up' (@($manifest.files | Where-Object { $_.path -match 'token' }).Count) 0
  $out = Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'backup-verify' @($dir))
  Check 'backup-verify exit code' ($out | Select-Object -Last 1) 0
  Set-Content -LiteralPath (Join-Path $Runtime 'desk\settings.json') -Value '{"a":2}' -NoNewline
  $out = Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'restore' @($dir))
  Check 'restore exit code' ($out | Select-Object -Last 1) 0
  Check 'settings restored' (Get-Content -LiteralPath (Join-Path $Runtime 'desk\settings.json') -Raw) '{"a":1}'
  Check 'the replaced settings kept' (@(Get-ChildItem -LiteralPath (Join-Path $Runtime 'backups') -Directory | Where-Object { $_.Name -like 'pre-restore-*' }).Count) 1
  $out = Invoke-DeskScript 'em-calibration.mjs' (Get-PlatformArgs 'em-calibration' @()) 6>&1
  Check 'em-calibration says insufficient sessions' ([bool](@($out | ForEach-Object { "$_" }) -match 'insufficient sessions')) $true
  Check 'em-calibration exit code' ($out | Select-Object -Last 1) 0
  $missing = Invoke-DeskScript 'backup.mjs' (Get-PlatformArgs 'backup' @((Join-Path $work 'no-such-folder'))) 6>$null
  Check 'backup to a missing folder fails (exit 1)' $missing 1
  Write-Output "launcher platform verbs: $($script:passed) checks passed"
} finally { Remove-Item -Recurse -Force -LiteralPath $work -ErrorAction SilentlyContinue }
