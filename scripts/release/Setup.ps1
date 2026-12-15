#Requires -Version 7.2
param([Parameter(Mandatory)][ValidateSet('Install','Uninstall')][string]$Action)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (![Environment]::Is64BitProcess -or !$IsWindows) { throw '请使用 Windows x64 上的 PowerShell 7 x64。' }
$name = 'com.autocatalog.local'
$base = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AutoCatalog'
$target = Join-Path $base 'NativeHost'
$manifest = Join-Path $target 'host.json'
$marker = Join-Path $target 'release.json'
$keys = 'Google\Chrome','Microsoft\Edge' | ForEach-Object { "HKCU:\Software\$_\NativeMessagingHosts\$name" }
$payload = @('AutoCatalog.NativeHost.exe','AutoCatalog.NativeHost.dll','AutoCatalog.NativeHost.deps.json',
    'AutoCatalog.NativeHost.runtimeconfig.json','AutoCatalog.Records.dll','Microsoft.Data.Sqlite.dll',
    'SQLitePCLRaw.core.dll','SQLitePCLRaw.batteries_v2.dll','SQLitePCLRaw.provider.winsqlite3.dll',
    'System.Security.Cryptography.ProtectedData.dll')
$files = $payload + @('host.json','release.json')

function Assert-RegularPath([string]$Path) {
    if ((Test-Path -LiteralPath $Path) -and ((Get-Item -Force -LiteralPath $Path).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "无法操作链接路径 $Path"
    }
}
function Assert-Registration([string]$Key) {
    if (Test-Path -LiteralPath $Key) {
        $entry = Get-Item -LiteralPath $Key
        if ($entry.GetValue('') -ne $manifest -or $entry.ValueCount -ne 1 -or $entry.SubKeyCount -ne 0) {
            throw "登记不属于当前安装或含其他设置，已停止。$Key"
        }
    }
}
function Set-Registration([string]$Key,[bool]$Present) {
    Assert-Registration $Key
    if ($Present -and !(Test-Path -LiteralPath $Key)) {
        New-Item -Path $Key -Value $manifest -Force | Out-Null
    } elseif (!$Present -and (Test-Path -LiteralPath $Key)) {
        Remove-Item -LiteralPath $Key -ErrorAction Stop
    }
    Assert-Registration $Key
    if ((Test-Path -LiteralPath $Key) -ne $Present) { throw "登记核对失败 $Key" }
}
function Confirm-Payload {
    $info = Get-Content -LiteralPath "$PSScriptRoot\release.json" -Raw | ConvertFrom-Json -AsHashtable
    if ($info.owner -cne $name -or $info.id -cnotmatch '^[a-p]{32}$' -or $info.protocol -ne 1 -or
        $info.version -notmatch '^\d+\.\d+\.\d+$' -or $info.hashes.Count -ne $payload.Count) {
        throw '组件清单或协议不匹配。'
    }
    foreach ($leaf in $payload) {
        $file = Join-Path "$PSScriptRoot\bin" $leaf
        if ((Get-FileHash -LiteralPath $file).Hash -ne $info.hashes[$leaf]) { throw "文件校验失败 $leaf" }
    }
    return $info
}
function Invoke-Setup {
    Assert-RegularPath $base
    Assert-RegularPath $target
    $registered = @{}
    foreach ($key in $keys) {
        Assert-Registration $key
        $registered[$key] = Test-Path -LiteralPath $key
    }
    $before = @{}
    foreach ($leaf in $files) {
        $path = Join-Path $target $leaf
        Assert-RegularPath $path
        if (Test-Path -LiteralPath $path) { $before[$leaf] = [IO.File]::ReadAllBytes($path) }
    }
    if ($before.Count -gt 0) {
        if (!$before.ContainsKey('release.json') -or (Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).owner -cne $name) {
            throw '安装目录已有其他来源的文件，未做改动。'
        }
    }
    $install = $Action -eq 'Install'
    if ($install) {
        $info = Confirm-Payload
        $runtime = Join-Path $env:ProgramW6432 'dotnet\dotnet.exe'
        if (!(Test-Path $runtime) -or !((& $runtime --list-runtimes) -match '^Microsoft.NETCore.App 10\.0\.')) {
            throw '请先安装 .NET 10 Runtime x64，然后重试。'
        }
        [void][IO.Directory]::CreateDirectory($target)
    }
    # Only files in the explicit allowlist can change. The records database lives outside it.
    $changed = [Collections.Generic.List[string]]::new()
    try {
        if ($install) {
            foreach ($leaf in $payload) {
                $dest = Join-Path $target $leaf
                $bytes = [IO.File]::ReadAllBytes((Join-Path "$PSScriptRoot\bin" $leaf))
                $changed.Add($leaf)
                [IO.File]::WriteAllBytes($dest,$bytes)
                if ((Get-FileHash -LiteralPath $dest).Hash -ne $info.hashes[$leaf]) { throw "写入校验失败 $leaf" }
            }
            $program = Join-Path $target 'AutoCatalog.NativeHost.exe'
            $changed.Add('release.json')
            [IO.File]::WriteAllBytes($marker,[IO.File]::ReadAllBytes("$PSScriptRoot\release.json"))
            $changed.Add('host.json')
            $descriptor = @{name=$name;description='AutoCatalog';path=$program;type='stdio';allowed_origins=@("chrome-extension://$($info.id)/")}
            [IO.File]::WriteAllText($manifest,($descriptor | ConvertTo-Json))
            $probe = Start-Process -FilePath $program -WindowStyle Hidden -Wait -PassThru
            if ($probe.ExitCode -ne 0) { throw '通信组件启动检查失败。' }
        }
        foreach ($key in $keys) { Set-Registration $key $install }
        if (!$install) {
            foreach ($leaf in $files) {
                if (!$before.ContainsKey($leaf)) { continue }
                [IO.File]::Delete((Join-Path $target $leaf))
                $changed.Add($leaf)
            }
        }
    } catch {
        $reason = $_.Exception.Message
        $issues = @()
        foreach ($leaf in $changed) {
            $path = Join-Path $target $leaf
            try {
                if ($before.ContainsKey($leaf)) { [IO.File]::WriteAllBytes($path,$before[$leaf]) }
                else { [IO.File]::Delete($path) }
            } catch { $issues += $leaf }
        }
        foreach ($key in $keys) {
            try { Set-Registration $key $registered[$key] } catch { $issues += $key }
        }
        if ($issues.Count) { throw "操作失败 $reason。请关闭浏览器后用原包修复 $issues" }
        throw "操作失败，已恢复原文件和登记。$reason"
    }
    if ($install) { Write-Output "已为当前用户登记 Chrome、Edge。扩展 ID 为 $($info.id)。请刷新会话页。" }
    else { Write-Output '已撤销当前用户的登记并移除组件。保留共享数据库和浏览器扩展。' }
}

$mutex = [Threading.Mutex]::new($false,"Local\$name-setup")
try {
    if (!$mutex.WaitOne(0)) { throw '另一个安装或卸载操作正在运行。' }
    try { Invoke-Setup } finally { $mutex.ReleaseMutex() }
} finally { $mutex.Dispose() }
