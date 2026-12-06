[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$OpenCodeArguments
)

$ErrorActionPreference = "Stop"
$env:OPENCODE_DISABLE_MODELS_FETCH = if ($env:OPENCODE_DISABLE_MODELS_FETCH) { $env:OPENCODE_DISABLE_MODELS_FETCH } else { "true" }
$env:OPENVIKING_CLI = Join-Path $HOME ".local\share\openviking-venv\Scripts\ov.exe"

& (Join-Path $PSScriptRoot "openviking-ready.ps1") | Out-Null
& (Join-Path $HOME ".local\bin\opencode.exe") @OpenCodeArguments
exit $LASTEXITCODE
