# Keep SDK selection and first-run files local to this process.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dotnet = Join-Path $env:ProgramW6432 'dotnet\dotnet.exe'
if (-not (Test-Path -LiteralPath $dotnet)) {
    throw "Install the x64 .NET SDK specified in global.json."
}

$env:DOTNET_CLI_HOME = Join-Path $root '.cache/dotnet'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
$env:DOTNET_NOLOGO = '1'
$env:NUGET_PACKAGES = Join-Path $root '.cache/nuget'
$env:PATH = "$(Split-Path -Parent $dotnet);$env:PATH"
Set-Location -LiteralPath $root
& $dotnet @args
exit $LASTEXITCODE
