# Offline build only; no SDK construction, restore, environment inspection or network.
#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$baseline = Join-Path $repoRoot 'runtime/rithmic-baseline'
$vendor = Join-Path $baseline 'vendor/13.7.0.0'
$output = Join-Path $baseline 'conformance-connection/bin'
$source = Join-Path $PSScriptRoot 'ConformanceConnection.cs'
$sdk = Join-Path $vendor 'win10/lib_472/rapiplus.dll'
$config = Join-Path $vendor 'samples/SamplesPlus.NET_472/SampleOrder.NET/App.config'
$compiler = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$references = 'C:/Program Files (x86)/Reference Assemblies/Microsoft/Framework/.NETFramework/v4.7.2'
if (Test-Path -LiteralPath $output) { throw 'Connection build directory exists; no overwrite. Preserve any earlier build and explicitly select a fresh output location before rebuilding.' }
if ((Get-FileHash -LiteralPath $sdk).Hash.ToLowerInvariant() -ne 'ce3e9a454366a96276f01aac4438080cd3bb628e35ee858557a0230412e7d770' -or
    (Get-FileHash -LiteralPath $config).Hash.ToLowerInvariant() -ne '47e5a0f101af4151d7f13d2d6bfa9b847d5b5e4a98d1f4674b7c015772746cdf') { throw 'Vendor SDK/config hash mismatch.' }
foreach ($path in @($compiler, (Join-Path $references 'mscorlib.dll'), (Join-Path $references 'System.dll'))) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Existing compiler/reference unavailable; no installation.' }
}
New-Item -ItemType Directory -Path $output | Out-Null
$arguments = @('/noconfig','/nologo','/nostdlib+','/target:exe','/platform:anycpu','/optimize+',
    ('/r:' + (Join-Path $references 'mscorlib.dll')), ('/r:' + (Join-Path $references 'System.dll')),
    ('/r:' + $sdk), ('/out:' + (Join-Path $output 'ConformanceConnection.exe')), $source)
& $compiler @arguments
if ($LASTEXITCODE -ne 0) { throw 'Offline compilation failed; incomplete output retained.' }
Copy-Item -LiteralPath $sdk -Destination (Join-Path $output 'rapiplus.dll')
Copy-Item -LiteralPath $config -Destination (Join-Path $output 'ConformanceConnection.exe.config')
$files = foreach ($name in @('ConformanceConnection.exe','ConformanceConnection.exe.config','rapiplus.dll')) {
    $path = Join-Path $output $name
    @{name=$name;sha256=(Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant();bytes=(Get-Item -LiteralPath $path).Length}
}
@{appName='kehi:TradeDesk.RithmicBridge';appVersion='0.1.0';sourceSha256=(Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant();
    compiler=$compiler;compilerArguments=$arguments;files=@($files);scope='TS connection only; prepared, not authorized to connect'} |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $baseline 'conformance-connection/build-manifest.json') -Encoding UTF8
Write-Output 'Connection-only application built offline. No provider execution authorized.'
