[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$OpenCodeArguments
)

$ErrorActionPreference = "Stop"
$scriptRoot = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }
$readyScript = Join-Path $scriptRoot "openviking-ready.ps1"
if (-not (Test-Path -LiteralPath $readyScript -PathType Leaf)) {
    throw "Missing OpenViking ready script: $readyScript"
}

$openCodeExe = Join-Path $scriptRoot "opencode.exe"
if (-not (Test-Path -LiteralPath $openCodeExe -PathType Leaf)) {
    $fallbackExe = Join-Path $HOME ".local\bin\opencode.exe"
    if (Test-Path -LiteralPath $fallbackExe -PathType Leaf) {
        $openCodeExe = $fallbackExe
    } else {
        throw "Missing OpenCode executable: $openCodeExe"
    }
}

& $readyScript | Out-Null

$environment = @{
    OPENVIKING_CLI = Join-Path $HOME ".local\share\openviking-venv\Scripts\ov.exe"
    OPENVIKING_CLI_CONFIG_FILE = Join-Path $HOME ".openviking\ovcli.conf"
    OPENCODE_DISABLE_MODELS_FETCH = if ($env:OPENCODE_DISABLE_MODELS_FETCH) { $env:OPENCODE_DISABLE_MODELS_FETCH } else { "true" }
}
$saved = @{}
$prevEap = $ErrorActionPreference
try {
    foreach ($name in $environment.Keys) {
        $saved[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
        [Environment]::SetEnvironmentVariable($name, $environment[$name], "Process")
    }
    $saved["OPENVIKING_ARK_API_KEY"] = [Environment]::GetEnvironmentVariable("OPENVIKING_ARK_API_KEY", "Process")
    Remove-Item Env:OPENVIKING_ARK_API_KEY -ErrorAction SilentlyContinue

    $ErrorActionPreference = "Continue"
    & $openCodeExe @OpenCodeArguments
    $code = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevEap
    foreach ($name in $saved.Keys) {
        [Environment]::SetEnvironmentVariable($name, $saved[$name], "Process")
    }
}
exit $code
