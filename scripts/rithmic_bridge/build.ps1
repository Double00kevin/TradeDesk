# Offline compiler metadata use only. Never executes the SDK or bridge.
throw 'Retired build entrypoint. Use scripts/rithmic_baseline/Build-OfficialSampleOrder.ps1 for the approved offline vendor baseline; see RUNBOOK#rithmic-baseline-phase2.'
$ErrorActionPreference='Stop'
$repoRoot=Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$outputRoot=Join-Path $repoRoot 'runtime\rithmic-live\bin'
$refs='C:\Program Files (x86)\Reference Assemblies\Microsoft\Framework\.NETFramework\v4.7.2'
$compiler='C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$sdk=Join-Path $repoRoot 'runtime\rithmic-plugin-probe\sdk\rapiplus.dll'
if((Get-FileHash -LiteralPath $sdk -Algorithm SHA256).Hash -ne 'CE3E9A454366A96276F01AAC4438080CD3BB628E35EE858557A0230412E7D770'){throw 'SDK hash mismatch'}
New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
$common=@('/noconfig','/nologo','/nostdlib+','/platform:anycpu',('/r:'+ (Join-Path $refs 'mscorlib.dll')),('/r:'+(Join-Path $refs 'System.dll')),('/r:'+(Join-Path $refs 'System.Core.dll')),('/r:'+(Join-Path $refs 'System.Web.Extensions.dll')))
& $compiler @common /target:library ('/out:'+(Join-Path $outputRoot 'TradeDesk.PluginProbe.Policy.dll')) (Join-Path $repoRoot 'scripts\rithmic_plugin_probe\Policy.cs')
if($LASTEXITCODE){throw 'Policy compilation failed'}
$policy='/r:'+(Join-Path $outputRoot 'TradeDesk.PluginProbe.Policy.dll')
& $compiler @common $policy /target:exe ('/out:'+(Join-Path $outputRoot 'TradeDesk.RithmicBridge.exe')) (Join-Path $PSScriptRoot 'Bootstrap.cs') (Join-Path $PSScriptRoot 'QueuePolicy.cs')
if($LASTEXITCODE){throw 'Bootstrap compilation failed'}
& $compiler @common $policy ('/r:'+$sdk) ('/r:'+(Join-Path $outputRoot 'TradeDesk.RithmicBridge.exe')) /target:library ('/out:'+(Join-Path $outputRoot 'TradeDesk.RithmicBridge.Worker.dll')) (Join-Path $PSScriptRoot 'Worker.cs')
if($LASTEXITCODE){throw 'Worker compilation failed'}
Copy-Item -LiteralPath $sdk -Destination (Join-Path $outputRoot 'rapiplus.dll')
Copy-Item -LiteralPath (Join-Path $repoRoot 'scripts\rithmic_plugin_probe\App.config') -Destination (Join-Path $outputRoot 'TradeDesk.RithmicBridge.exe.config')
Write-Output 'Offline .NET Framework4.7.2 AnyCPU compilation passed; SDK not executed.'
& $compiler @common $policy ('/r:'+(Join-Path $outputRoot 'TradeDesk.RithmicBridge.exe')) /target:exe ('/out:'+(Join-Path $outputRoot 'TradeDesk.RithmicConformance.exe')) (Join-Path $PSScriptRoot 'ConformanceLogPolicy.cs') (Join-Path $PSScriptRoot 'ConformanceBootstrap.cs')
if($LASTEXITCODE){throw 'Conformance bootstrap compilation failed'}
& $compiler @common $policy ('/r:'+$sdk) ('/r:'+(Join-Path $outputRoot 'TradeDesk.RithmicBridge.exe')) /target:library ('/out:'+(Join-Path $outputRoot 'TradeDesk.RithmicConformance.Worker.dll')) (Join-Path $PSScriptRoot 'ConformanceTransport.cs') (Join-Path $PSScriptRoot 'ConformanceLifecycle.cs') (Join-Path $PSScriptRoot 'ConformanceWorker.cs')
if($LASTEXITCODE){throw 'Conformance worker compilation failed'}
Copy-Item -LiteralPath (Join-Path $repoRoot 'scripts\rithmic_plugin_probe\App.config') -Destination (Join-Path $outputRoot 'TradeDesk.RithmicConformance.exe.config')
Write-Output 'Separate Test TS-only idle conformance compilation passed; SDK not executed.'
& $compiler @common /target:exe ('/out:'+(Join-Path $outputRoot 'TradeDesk.ConformanceLogPolicyChecks.exe')) (Join-Path $PSScriptRoot 'ConformanceLogPolicy.cs') (Join-Path $PSScriptRoot 'ConformanceLogPolicyChecks.cs')
if($LASTEXITCODE){throw 'Conformance log policy checks compilation failed'}
& (Join-Path $outputRoot 'TradeDesk.ConformanceLogPolicyChecks.exe')
if($LASTEXITCODE){throw 'SDK-free log policy checks failed'}
& $compiler @common /target:exe ('/out:'+(Join-Path $outputRoot 'TradeDesk.ConformanceLifecycleChecks.exe')) (Join-Path $PSScriptRoot 'ConformanceTransport.cs') (Join-Path $PSScriptRoot 'ConformanceLifecycle.cs') (Join-Path $PSScriptRoot 'ConformanceLifecycleChecks.cs')
if($LASTEXITCODE){throw 'Conformance lifecycle checks compilation failed'}
& (Join-Path $outputRoot 'TradeDesk.ConformanceLifecycleChecks.exe')
if($LASTEXITCODE){throw 'SDK-free conformance lifecycle checks failed'}
& $compiler @common /target:exe ('/out:'+(Join-Path $outputRoot 'TradeDesk.QueuePolicyChecks.exe')) (Join-Path $PSScriptRoot 'QueuePolicy.cs') (Join-Path $PSScriptRoot 'QueuePolicyChecks.cs')
if($LASTEXITCODE){throw 'Queue checks compilation failed'}
# This separate executable has no SDK/Worker/Bootstrap reference or load path.
& (Join-Path $outputRoot 'TradeDesk.QueuePolicyChecks.exe')
if($LASTEXITCODE){throw 'SDK-free queue checks failed'}
