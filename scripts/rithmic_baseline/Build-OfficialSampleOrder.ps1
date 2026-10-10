# Offline build adapter. Vendor source/project/configuration remain unchanged.
# The installed Framework compiler avoids any dependency installation or restore.
# See RUNBOOK#rithmic-baseline-phase2 for the approved scope and adaptations.
#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$baseline = Join-Path $repoRoot 'runtime/rithmic-baseline'
$vendor = Join-Path $baseline 'vendor/13.7.0.0'
$output = Join-Path $baseline 'sampleorder/bin'
$compiler = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$references = 'C:/Program Files (x86)/Reference Assemblies/Microsoft/Framework/.NETFramework/v4.7.2'
$required = @(
    @('samples/SamplesPlus.NET_src/SampleOrder.cs', 'bb6dc41cde80c81bb3d6c1ca2885872d42297e17850d6fbc3800fb366d64d6d9'),
    @('samples/SamplesPlus.NET_src/SampleOrder_AssemblyInfo.cs', '7748803824266f98a2fd935c75c1b613c6b7a5803fcb454249df1567e5282b20'),
    @('samples/SamplesPlus.NET_472/SampleOrder.NET/SampleOrder.NET.csproj', '0e9cd257ac3ec98f4ce3ce6f6f5fe178c015eac69f8ecf4805f4b4444f84ff5e'),
    @('samples/SamplesPlus.NET_472/SampleOrder.NET/App.config', '47e5a0f101af4151d7f13d2d6bfa9b847d5b5e4a98d1f4674b7c015772746cdf'),
    @('win10/lib_472/rapiplus.dll', 'ce3e9a454366a96276f01aac4438080cd3bb628e35ee858557a0230412e7d770')
)
if (Test-Path -LiteralPath $output) { throw 'Baseline build directory already exists; no overwrite.' }
if ((Get-FileHash -LiteralPath (Join-Path $baseline 'originals/RApiPlus.NET.13.7.0.0.zip') -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'd828d5a4155f0d4e2c3d7f9c1cee4bb959ffbb5453786107e632eca01fea24d0') { throw 'Official archive hash mismatch.' }
foreach ($row in $required) {
    if ((Get-FileHash -LiteralPath (Join-Path $vendor $row[0]) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $row[1]) { throw 'Vendor source/configuration/SDK hash mismatch.' }
}
foreach ($path in @($compiler, (Join-Path $references 'mscorlib.dll'), (Join-Path $references 'System.dll'))) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Required existing compiler/reference file unavailable; no installation attempted.' }
}
New-Item -ItemType Directory -Path $output | Out-Null
$arguments = @('/noconfig', '/nologo', '/nostdlib+', '/target:exe', '/platform:anycpu', '/optimize+', '/define:TRACE',
    ('/r:' + (Join-Path $references 'mscorlib.dll')), ('/r:' + (Join-Path $references 'System.dll')),
    ('/r:' + (Join-Path $vendor 'win10/lib_472/rapiplus.dll')), ('/out:' + (Join-Path $output 'SampleOrder.NET.exe')),
    (Join-Path $vendor 'samples/SamplesPlus.NET_src/SampleOrder.cs'),
    (Join-Path $vendor 'samples/SamplesPlus.NET_src/SampleOrder_AssemblyInfo.cs'))
& $compiler @arguments
if ($LASTEXITCODE -ne 0) { throw 'Offline compilation failed; incomplete output retained for review.' }
Copy-Item -LiteralPath (Join-Path $vendor 'win10/lib_472/rapiplus.dll') -Destination (Join-Path $output 'rapiplus.dll')
Copy-Item -LiteralPath (Join-Path $vendor 'samples/SamplesPlus.NET_472/SampleOrder.NET/App.config') -Destination (Join-Path $output 'SampleOrder.NET.exe.config')
$files = foreach ($name in @('SampleOrder.NET.exe', 'SampleOrder.NET.exe.config', 'rapiplus.dll')) {
    $path = Join-Path $output $name
    @{ name = $name; bytes = (Get-Item -LiteralPath $path).Length; sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }
}
@{ schemaVersion = 1; clientDate = '2026-10-09'; appName = 'SampleOrder.NET'; appVersion = '1.0.0.0';
    frameworkTarget = '4.7.2'; platform = 'AnyCPU'; compiler = $compiler;
    compilerFileVersion = (Get-Item -LiteralPath $compiler).VersionInfo.FileVersion; compilerArguments = $arguments;
    adaptation = 'Existing csc with explicit Framework4.7.2 references; equivalent vendor Release/TRACE/AnyCPU settings; official project preserved, not driven through legacy MSBuild or package restore.';
    vendorFiles = $required; files = @($files); providerExecution = 'Not authorized; offline compilation only'
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $baseline 'sampleorder/build-manifest.json') -Encoding UTF8
Write-Output 'Official SampleOrder source/identity unchanged; offline Framework4.7.2 AnyCPU build complete. Provider execution not authorized.'
