# Run with pwsh in a separate process so SDK selection stays local.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Invoke-ProjectCheck {
    param(
        [string] $Label,
        [string] $Program,
        [string[]] $Arguments
    )

    Write-Host ">>> $Label"
    & $Program @Arguments
    # Native program failures do not always raise PowerShell exceptions.
    if ($LASTEXITCODE -ne 0) {
        $code = $LASTEXITCODE
        [Console]::Error.WriteLine("FAILED - $Label (exit $code)")
        exit $code
    }
}

$sdk = @('-NoProfile', '-File', 'scripts/dotnet.ps1')
$solution = 'AutoCatalog.slnx'

Invoke-ProjectCheck 'Biome' node @('--run', 'lint')
Invoke-ProjectCheck 'TypeScript and extension build' node @('--run', 'build')
Invoke-ProjectCheck '.NET build and analyzers' pwsh ($sdk + @(
    'build', $solution, '--no-restore', '/m:1', '--disable-build-servers'
))
Invoke-ProjectCheck '.NET format' pwsh ($sdk + @(
    'format', $solution, '--no-restore', '--verify-no-changes'
))
Invoke-ProjectCheck 'Vitest' node @('--run', 'test')
Invoke-ProjectCheck 'xUnit' pwsh ($sdk + @('test', $solution, '--no-build', '/m:1'))
Invoke-ProjectCheck 'Chrome and Edge' node @('--run', 'test:browser')
Invoke-ProjectCheck 'Windows startup and shutdown' pwsh @('-NoProfile', '-File', 'scripts/smoke.ps1')
Write-Host 'All project checks passed.'
