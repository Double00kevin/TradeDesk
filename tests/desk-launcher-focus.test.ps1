# Offline regression: an already-running desk brings its window forward instead of opening a second main window.
# Extracts Focus-DeskWindow only; never starts, stops or opens anything.
param([string]$Launcher = (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\desk\TradeDesk.ps1'))
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Launcher, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Launcher syntax errors' }
$title = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$MainWindowTitle' }, $true)
$fn = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Focus-DeskWindow' }, $true)
if (-not $title -or -not $fn) { throw 'Focus-DeskWindow or $MainWindowTitle missing' }
Invoke-Expression $title.Extent.Text; Invoke-Expression $fn.Extent.Text
function Check($name, $got, $expected) { if ($got -ne $expected) { throw "$name FAILED: expected $expected, got $got" }; Write-Output ("PASS: " + $name) }
$desk = Get-Content (Join-Path (Split-Path $PSScriptRoot -Parent) 'desk.html') -Raw
$popout = Get-Content (Join-Path (Split-Path $PSScriptRoot -Parent) 'desk-popout.html') -Raw
Check 'the main window title is the one the launcher looks for' ($desk -match "<title>$([regex]::Escape($MainWindowTitle))</title>") $true
Check 'pop-outs have another title' ($popout -match "<title>$([regex]::Escape($MainWindowTitle))</title>") $false
$asked = $null
Check 'an open desk window is brought forward' (Focus-DeskWindow { param($t) $script:asked = $t; $true }) $true
Check 'it asks for the main window title' $asked $MainWindowTitle
Check 'no desk window: the caller opens one' (Focus-DeskWindow { param($t) $false }) $false
Check 'an activation error counts as no window' (Focus-DeskWindow { param($t) throw 'COM unavailable' }) $false
Write-Output '6/6 offline launcher focus checks passed.'
