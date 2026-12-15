param(
    [ValidateSet('chrome','msedge')] [string] $Channel,
    [ValidatePattern('^[a-p]{32}$')] [string] $Id,
    [ValidatePattern('^com\.autocatalog\.test_[a-f0-9]{12}$')] [string] $Name,
    [switch] $Unregister,
    [switch] $ReuseTestHost
)
$ErrorActionPreference = 'Stop'
$vendor = if ($Channel -eq 'chrome') { 'Google\Chrome' } else { 'Microsoft\Edge' }
$key = "HKCU:\Software\$vendor\NativeMessagingHosts\$Name"
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$target = Join-Path $root ".cache\$Name"
$file = Join-Path $target 'host.json'
if ($Unregister) {
    # Only remove the single disposable key that points at our own test manifest.
    if ((Get-Item -LiteralPath $key).GetValue('') -ne $file) { throw 'Unexpected manifest' }
    Remove-Item -LiteralPath $key
    if (Test-Path -LiteralPath $key) { throw 'Registration still present' }
    return
}
if (Test-Path -LiteralPath $key) { throw 'Test name already used' }
if ($ReuseTestHost) {
    # Both disposable browsers load the same test extension directory and use one test store.
    $manifest = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($manifest.name -ne $Name -or $manifest.path -ne (Join-Path $target 'AutoCatalog.NativeHost.exe') -or
        $manifest.allowed_origins.Count -ne 1 -or $manifest.allowed_origins[0] -ne "chrome-extension://$Id/") {
        throw 'Unexpected test registration'
    }
    New-Item -Path $key -Force -Value $file | Out-Null
    return
}
if (Test-Path -LiteralPath $target) { throw 'Test name already used' }
New-Item -ItemType Directory -Path $target | Out-Null
Copy-Item -Path "$root\windows\AutoCatalog.NativeHost\bin\Debug\net10.0-windows\*" -Destination $target -Recurse
@{
    name = $Name
    description = 'AutoCatalog disposable integration test'
    type = 'stdio'
    path = Join-Path $target 'AutoCatalog.NativeHost.exe'
    allowed_origins = @("chrome-extension://$Id/")
} | ConvertTo-Json | Set-Content -LiteralPath $file -Encoding utf8
New-Item -Path $key -Force -Value $file | Out-Null
