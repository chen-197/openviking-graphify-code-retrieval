[CmdletBinding()]
param(
    [ValidateSet("auto", "lazy", "retrieval")]
    [string]$ToolProfile = "auto",
    [switch]$ProviderDoctor
)

$ErrorActionPreference = "Stop"
$localBin = Join-Path $HOME ".local\bin"
$venv = Join-Path $HOME ".local\share\openviking-venv"
$ov = Join-Path $venv "Scripts\ov.exe"
$launcher = Join-Path $localBin "opencode-openviking.ps1"

& (Join-Path $localBin "openviking-ready.ps1") | Out-Null
$health = @(& $ov health -o json) | Where-Object { $_ -is [string] -and $_.Trim().StartsWith("{") } | Select-Object -Last 1 | ConvertFrom-Json
if (-not ($health.result.healthy -or $health.result.is_healthy)) { throw "OpenViking health check failed." }
Write-Output "openviking_health=pass"

$env:OPENCODE_DISABLE_MODELS_FETCH = "true"
& $launcher debug config | Out-Null
if ($LASTEXITCODE -ne 0) { throw "OpenCode config check failed." }
Write-Output "opencode_config=pass"
$skills = & $launcher debug skill | ConvertFrom-Json
if (-not ($skills | Where-Object { $_.name -eq "openviking-graphify-code-retrieval" })) { throw "SKILL load check failed." }
Write-Output "skill_load=pass"

$resolvedProfile = $ToolProfile
if ($resolvedProfile -eq "auto") {
    $ovToolFile = Join-Path $HOME ".config\opencode\tools\ov.ts"
    if (Test-Path -LiteralPath $ovToolFile -PathType Leaf) {
        $toolContent = Get-Content -Raw -Path $ovToolFile
        if ($toolContent -match "lazy-tool-runtime|opencode-lazy-tools") {
            $resolvedProfile = "lazy"
        } else {
            $resolvedProfile = "retrieval"
        }
    } else {
        $resolvedProfile = "retrieval"
    }
}
Write-Output "tool_profile=$resolvedProfile"

$beginInput = @{
    task = "architecture"; profile = "compact"; graph_mode = "off"
    routing_objective = "balanced"; startup_mode = "fast"; artifact_mode = $false
    required_topics = @("deployment"); required_inventories = @()
    root = "viking://resources/code-source"
}

if ($resolvedProfile -eq "lazy") {
    $paramsJson = @{ operation = "ov_begin"; input = $beginInput } | ConvertTo-Json -Depth 5 -Compress
    $paramsArg = if ($PSVersionTable.PSVersion.Major -lt 7) { $paramsJson -replace '"', '\"' } else { $paramsJson }
    $outer = & $launcher debug agent build --tool ov_call --params $paramsArg | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw "OpenCode ov_call check failed." }
} else {
    $paramsJson = $beginInput | ConvertTo-Json -Depth 5 -Compress
    $paramsArg = if ($PSVersionTable.PSVersion.Major -lt 7) { $paramsJson -replace '"', '\"' } else { $paramsJson }
    $outer = & $launcher debug agent build --tool ov_begin --params $paramsArg | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw "OpenCode ov_begin check failed." }
}
$result = $outer.result.output | ConvertFrom-Json
$parts = @{}
foreach ($item in $result.startup.parts) { $parts[$item.name] = $item }
if (-not $result.started -or -not $parts.status.ok -or -not $parts.map.ok) {
    throw "OpenCode $resolvedProfile startup check did not complete startup."
}
if ($resolvedProfile -eq "lazy") {
    Write-Output "opencode_ov_call=pass"
} else {
    Write-Output "opencode_ov_begin=pass"
}

if ($ProviderDoctor) {
    $credentialPath = Join-Path $HOME ".openviking\ark-key.clixml"
    $previousKey = $env:OPENVIKING_ARK_API_KEY
    $previousCostMap = $env:LITELLM_LOCAL_MODEL_COST_MAP
    try {
        if (Test-Path -LiteralPath $credentialPath -PathType Leaf) {
            $credential = Import-Clixml -LiteralPath $credentialPath
            $env:OPENVIKING_ARK_API_KEY = $credential.GetNetworkCredential().Password
        }
        $env:LITELLM_LOCAL_MODEL_COST_MAP = "True"
        & (Join-Path $venv "Scripts\openviking-server.exe") doctor --config (Join-Path $HOME ".openviking\ov.conf")
        $doctorExitCode = $LASTEXITCODE
    } finally {
        [Environment]::SetEnvironmentVariable("OPENVIKING_ARK_API_KEY", $previousKey, "Process")
        [Environment]::SetEnvironmentVariable("LITELLM_LOCAL_MODEL_COST_MAP", $previousCostMap, "Process")
    }
    if ($doctorExitCode -ne 0) { throw "OpenViking embedding provider doctor failed." }
    Write-Output "embedding_provider_doctor=pass"
}
Write-Output "DEPLOYMENT_VERIFIED"
