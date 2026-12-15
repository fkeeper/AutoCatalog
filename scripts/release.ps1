#Requires -Version 7.2
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
function Invoke-Step([string]$Program,[string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Failed: $Program $Arguments" }
}
function Read-JsonFile($Path) { Get-Content -Raw -LiteralPath $Path | ConvertFrom-Json -AsHashtable }
function Write-JsonFile($Value,$Path) { $Value | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $Path -Encoding utf8NoBOM }
function Get-Hash($Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Write-Archive($Root,$Files,$Destination) {
    $stream = [IO.File]::Create($Destination)
    try {
        $zip = [IO.Compression.ZipArchive]::new($stream,'Create',$true)
        try {
            foreach ($file in $Files) {
                $relative = [IO.Path]::GetRelativePath($Root,$file.FullName).Replace('\','/')
                $entry = $zip.CreateEntry($relative)
                $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
                $writer = $entry.Open()
                try { $writer.Write([IO.File]::ReadAllBytes($file.FullName)) } finally { $writer.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
}
$pkg = Read-JsonFile 'package.json'
$v = $pkg.version
if ($v -notmatch '^\d+\.\d+\.\d+$' -or $v -ne ([xml](Get-Content Directory.Build.props -Raw)).Project.PropertyGroup.Version) { throw 'Check project versions' }
$stage = Join-Path $PWD ".cache\build-$([guid]::NewGuid().ToString('N'))"
$publish = Join-Path $stage 'publish'
$bundle = Join-Path $stage 'bundle'
$web = Join-Path $bundle 'extension'
$share = Join-Path $bundle 'sharing'
$bin = Join-Path $share 'bin'
$out = Join-Path $PWD 'artifacts'
foreach ($dir in $web,$bin,$out) { [void][IO.Directory]::CreateDirectory($dir) }
Invoke-Step pnpm.cmd @('install','--frozen-lockfile')
Invoke-Step node @('--run','build')
$sdk = @('-NoProfile','-File','scripts/dotnet.ps1')
Invoke-Step pwsh ($sdk + @('restore','AutoCatalog.slnx','--locked-mode'))
Invoke-Step pwsh ($sdk + @('publish','windows/AutoCatalog.NativeHost/AutoCatalog.NativeHost.csproj','-c','Release','--no-restore','--no-self-contained','--disable-build-servers','-o',$publish))
$manifest = Read-JsonFile 'dist/extension/manifest.json'
if ($manifest.version -ne $v) {throw 'Extension version mismatch'}
# Only a public key is distributed. Both browsers derive the same unpacked ID.
$manifest.key = (Get-Content 'scripts/release/extension-public.txt' -Raw).Trim()
$digest = [Security.Cryptography.SHA256]::HashData([Convert]::FromBase64String($manifest.key))
$id = -join ($digest[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
Write-JsonFile $manifest "$web\manifest.json"
foreach ($file in 'panel.css','panel.html','panel.js','content.js','worker.js','popup.html','popup.js') {
    Copy-Item -LiteralPath "dist\extension\$file" -Destination $web
}
$files = @('AutoCatalog.NativeHost.exe','AutoCatalog.NativeHost.dll','AutoCatalog.NativeHost.runtimeconfig.json',
    'AutoCatalog.NativeHost.deps.json','AutoCatalog.Records.dll','Microsoft.Data.Sqlite.dll','SQLitePCLRaw.batteries_v2.dll',
    'SQLitePCLRaw.core.dll','SQLitePCLRaw.provider.winsqlite3.dll','System.Security.Cryptography.ProtectedData.dll')
$hashes = [ordered]@{}
foreach ($file in $files) {
    Copy-Item -LiteralPath "$publish\$file" -Destination $bin
    $hashes[$file] = Get-Hash "$bin\$file"
}
$protocol = (Read-JsonFile 'contracts/defaults.json').transport.version
if ($protocol -ne 1) {throw 'Check protocol compatibility'}
Write-JsonFile ([ordered]@{owner='com.autocatalog.local';version=$v;protocol=$protocol;id=$id;hashes=$hashes}) "$share\release.json"
Copy-Item -LiteralPath 'scripts/release/Setup.ps1' -Destination $share
foreach ($action in 'Install','Uninstall') {
    $lines = @('@echo off','setlocal','where pwsh.exe >nul 2>&1','if errorlevel 1 (',
        '  echo PowerShell 7 x64 required.','  pause','  exit /b 1',')',
        ('pwsh.exe -NoProfile -File "%~dp0Setup.ps1" -Action '+$action),
        'set "result=%errorlevel%"','pause','exit /b %result%')
    [IO.File]::WriteAllLines("$share\$action.cmd",$lines,[Text.Encoding]::ASCII)
}
(Get-Content 'scripts/release/guide.txt' -Raw).Replace('@VERSION@',$v).Replace('@ID@',$id) | Set-Content "$bundle\使用说明.txt" -Encoding utf8BOM
$deps = (Read-JsonFile 'windows/AutoCatalog.NativeHost/packages.lock.json').dependencies.Values | Select-Object -First 1
$runtime = [ordered]@{}
foreach ($pair in $deps.GetEnumerator()) {
    if ($pair.Value.type -ne 'Project') { $runtime[$pair.Key] = $pair.Value.resolved }
}
Write-JsonFile ([ordered]@{
    version=$v;protocol=$protocol;extensionId=$id;extensionRuntime='Chrome / Edge MV3';
    nativeRuntime='Windows x64 .NET 10, winsqlite3';setup='PowerShell 7.2+ x64';
    libraries=$runtime;node=$pkg.engines.node;pnpm=$pkg.engines.pnpm;sdk=(Read-JsonFile 'global.json').sdk.version;
    buildTools=$pkg.devDependencies;pnpmLock=(Get-Hash 'pnpm-lock.yaml');nugetLock=(Get-Hash 'windows/AutoCatalog.NativeHost/packages.lock.json')
}) "$bundle\dependencies.json"
Copy-Item -LiteralPath 'LICENSE','THIRD-PARTY-NOTICES.txt' -Destination $bundle
$all = Get-ChildItem -LiteralPath $bundle -Recurse -File | Sort-Object FullName
$all | ForEach-Object { "$(Get-Hash $_.FullName)  $([IO.Path]::GetRelativePath($bundle,$_.FullName))" } | Set-Content "$bundle\SHA256SUMS.txt"
$base = "AutoCatalog-$v"
Write-Archive $bundle (@(Get-ChildItem $web -File | Sort-Object Name) + @(Get-Item "$bundle/LICENSE")) "$stage\$base-extension.zip"
Write-Archive $bundle (Get-ChildItem $bundle -Recurse -File | Sort-Object FullName) "$stage\$base-windows-x64.zip"
$archives = Get-ChildItem $stage -Filter '*.zip' -File | Sort-Object Name
$archives | ForEach-Object { "$(Get-Hash $_.FullName)  $($_.Name)" } | Set-Content "$stage\$base.sha256"
foreach ($file in $archives) { Copy-Item -LiteralPath $file.FullName -Destination $out -Force }
Copy-Item -LiteralPath "$stage\$base.sha256" -Destination $out -Force
Invoke-Step pwsh @('-NoProfile','-File','tests/release/verify.ps1','-Output',"$stage\check")
Write-Output "Verified in $stage\check"
