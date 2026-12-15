# Verify the bytes from both archives, never the build tree.
param([Parameter(Mandatory)][string]$Output)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$release = Join-Path $root 'artifacts'
$v = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version
if (Test-Path -LiteralPath $Output) { throw 'Choose a new verification directory.' }
$null = New-Item -ItemType Directory -Path $Output
$checks = Get-Content "$release\AutoCatalog-$v.sha256"
foreach ($kind in 'extension','windows-x64') {
    $name = "AutoCatalog-$v-$kind.zip"
    $hash = (Get-FileHash "$release\$name").Hash
    if ("$hash  $name" -notin $checks) { throw "Bad archive hash: $name" }
    Expand-Archive -LiteralPath "$release\$name" -DestinationPath "$Output\$kind"
}
$full = "$Output\windows-x64"
$web = 'content.js','manifest.json','panel.css','panel.html','panel.js','worker.js','popup.html','popup.js'
$runtime = @('AutoCatalog.NativeHost.exe','AutoCatalog.NativeHost.dll','AutoCatalog.NativeHost.runtimeconfig.json',
    'AutoCatalog.NativeHost.deps.json','AutoCatalog.Records.dll','Microsoft.Data.Sqlite.dll','SQLitePCLRaw.batteries_v2.dll',
    'SQLitePCLRaw.core.dll','SQLitePCLRaw.provider.winsqlite3.dll','System.Security.Cryptography.ProtectedData.dll')
$wanted = @('LICENSE','THIRD-PARTY-NOTICES.txt','使用说明.txt','dependencies.json','SHA256SUMS.txt','sharing\Install.cmd','sharing\Uninstall.cmd','sharing\Setup.ps1','sharing\release.json')
$wanted += $web | ForEach-Object { "extension\$_" }
$wanted += $runtime | ForEach-Object { "sharing\bin\$_" }
$files = Get-ChildItem -LiteralPath $full -Recurse -Force -File
$actual = $files | ForEach-Object { [IO.Path]::GetRelativePath($full,$_.FullName) }
if (Compare-Object $wanted $actual) { throw 'Unexpected release file list' }
$inside = Get-Content "$full\SHA256SUMS.txt"
foreach ($file in $files) {
    $path = [IO.Path]::GetRelativePath($full,$file.FullName)
    if ($path -ne 'SHA256SUMS.txt' -and "$((Get-FileHash $file.FullName).Hash)  $path" -notin $inside) { throw "Bad payload: $path" }
}
if ((Get-ChildItem "$Output\extension" -Force -Recurse -File).Count -ne ($web.Count + 1)) {throw 'Unexpected web package'}
foreach ($notice in 'LICENSE','THIRD-PARTY-NOTICES.txt') {
    if ((Get-FileHash "$root/$notice").Hash -ne (Get-FileHash "$full/$notice").Hash) { throw "Missing notice $notice" }
}
if ((Get-FileHash "$root/LICENSE").Hash -ne (Get-FileHash "$Output/extension/LICENSE").Hash) { throw 'Incorrect web license' }
foreach ($name in $web) {
    if ((Get-FileHash "$Output\extension\extension\$name").Hash -ne (Get-FileHash "$full\extension\$name").Hash) {throw 'Mismatched extension builds'}
}
$manifest = Get-Content "$full\extension\manifest.json" -Raw | ConvertFrom-Json
$info = Get-Content "$full\sharing\release.json" -Raw | ConvertFrom-Json
if ($manifest.version -ne $v -or $info.version -ne $v -or $info.protocol -ne 1 -or !$manifest.key) {throw 'Unexpected metadata'}
if ((Get-Item "$full\sharing\bin\AutoCatalog.NativeHost.exe").VersionInfo.ProductVersion.Split('+')[0] -ne $v) { throw 'Unexpected binary version' }
Write-Output "PASS $v, fixed ID $($info.id), $($files.Count) full and $($web.Count) web files"
