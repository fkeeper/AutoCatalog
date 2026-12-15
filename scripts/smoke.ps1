# Do not attach to personal applications during unattended tests.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
foreach ($name in 'AutoCatalog.NativeHost') {
    $file = Join-Path $root "windows/$name/bin/Debug/net10.0-windows/$name.exe"
    $process = Start-Process -FilePath $file -PassThru -WindowStyle Hidden
    if (-not $process.WaitForExit(10000)) {
        $process.Kill()
        throw "$name did not exit in ten seconds."
    }
    if ($process.ExitCode -ne 0) {
        throw "$name exited with $($process.ExitCode)."
    }
    Write-Output "$name exited successfully."
}
