# Builds the TradeDesk Rithmic bridge with the .NET Framework compiler that ships with
# Windows (no Visual Studio needed). Offline: compiles and runs SDK-free/SDK-type checks,
# never logs in. Called automatically by TradeDesk.cmd when sources changed.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\rithmic_bridge\build.ps1 [-Checks]
param([switch]$Checks)
$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$out = Join-Path $repo 'runtime\rithmic-live\bin'
$sdk = Join-Path $repo 'runtime\rithmic-plugin-probe\sdk\rapiplus.dll'
$sdkHash = 'CE3E9A454366A96276F01AAC4438080CD3BB628E35EE858557A0230412E7D770'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'The .NET Framework 4.x compiler (csc.exe) was not found.' }
if (-not (Test-Path $sdk)) { throw "Rithmic R|API+ 13.7 SDK not found at $sdk" }
if ((Get-FileHash -LiteralPath $sdk -Algorithm SHA256).Hash -ne $sdkHash) { throw 'Rithmic SDK hash mismatch (expected R|API+ .NET 13.7.0.0).' }
$refs = 'C:\Program Files (x86)\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2'
if (Test-Path (Join-Path $refs 'mscorlib.dll')) {
  $common = @('/noconfig', '/nologo', '/nostdlib+', '/platform:anycpu', '/langversion:5', '/optimize+',
    ('/r:' + (Join-Path $refs 'mscorlib.dll')), ('/r:' + (Join-Path $refs 'System.dll')), ('/r:' + (Join-Path $refs 'System.Core.dll')), ('/r:' + (Join-Path $refs 'System.Web.Extensions.dll')))
} else {
  $common = @('/nologo', '/platform:anycpu', '/langversion:5', '/optimize+', '/r:System.Web.Extensions.dll')
}
New-Item -ItemType Directory -Path $out -Force | Out-Null
# Keep one copy of whatever bridge was installed before the first rebuild.
$backup = Join-Path $repo 'runtime\rithmic-live\bin.before-desk'
if ((Test-Path (Join-Path $out 'TradeDesk.RithmicBridge.exe')) -and -not (Test-Path $backup)) { Copy-Item -Recurse $out $backup }
$src = $PSScriptRoot
function Compile([string[]]$arguments, [string]$what) {
  & $csc @common @arguments
  if ($LASTEXITCODE) { throw "$what compilation failed" }
}
Compile @('/target:exe', ('/out:' + (Join-Path $out 'TradeDesk.RithmicBridge.exe')), (Join-Path $src 'Bootstrap.cs'), (Join-Path $src 'Protocol.cs'), (Join-Path $src 'Output.cs'), (Join-Path $src 'WinCred.cs')) 'Bridge bootstrap'
Compile @(('/r:' + $sdk), ('/r:' + (Join-Path $out 'TradeDesk.RithmicBridge.exe')), '/target:library', ('/out:' + (Join-Path $out 'TradeDesk.RithmicBridge.Worker.dll')), (Join-Path $src 'Worker.cs')) 'Bridge worker'
Copy-Item -LiteralPath $sdk -Destination (Join-Path $out 'rapiplus.dll') -Force
Copy-Item -LiteralPath (Join-Path $repo 'scripts\rithmic_plugin_probe\App.config') -Destination (Join-Path $out 'TradeDesk.RithmicBridge.exe.config') -Force
Write-Output 'Bridge built: runtime\rithmic-live\bin (SDK not executed).'
if ($Checks) {
  $checksOut = Join-Path $repo 'runtime\rithmic-live\checks'
  New-Item -ItemType Directory -Path $checksOut -Force | Out-Null
  Copy-Item -LiteralPath $sdk -Destination (Join-Path $checksOut 'rapiplus.dll') -Force
  Compile @(('/r:' + $sdk), '/target:exe', '/main:TradeDesk.RithmicBridge.BridgeChecks', ('/out:' + (Join-Path $checksOut 'BridgeChecks.exe')),
    (Join-Path $src 'BridgeChecks.cs'), (Join-Path $src 'Worker.cs'), (Join-Path $src 'Protocol.cs'), (Join-Path $src 'Output.cs'), (Join-Path $src 'Bootstrap.cs'), (Join-Path $src 'WinCred.cs')) 'Bridge checks'
  & (Join-Path $checksOut 'BridgeChecks.exe')
  if ($LASTEXITCODE) { throw 'Bridge checks failed' }
}
