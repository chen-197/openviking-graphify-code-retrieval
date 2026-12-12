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

function Invoke-NativeSafe {
    param([string]$FilePath, [string[]]$Arguments = @(), [switch]$CaptureStdout)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        if ($CaptureStdout) {
            $out = & $FilePath @Arguments 2>$null
            return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $out }
        } else {
            & $FilePath @Arguments
            return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $null }
        }
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

& (Join-Path $localBin "openviking-ready.ps1") | Out-Null
$healthRes = Invoke-NativeSafe $ov @("health", "-o", "json") -CaptureStdout
if ($healthRes.ExitCode -ne 0) { throw "OpenViking health check failed." }
$health = @($healthRes.Output) | Where-Object { $_ -is [string] -and $_.Trim().StartsWith("{") } | Select-Object -Last 1 | ConvertFrom-Json
if (-not ($health.result.healthy -or $health.result.is_healthy)) { throw "OpenViking health check failed." }
Write-Output "openviking_health=pass"

$env:OPENCODE_DISABLE_MODELS_FETCH = "true"
$cfgRes = Invoke-NativeSafe $launcher @("debug", "config") -CaptureStdout
if ($cfgRes.ExitCode -ne 0) { throw "OpenCode config check failed." }
Write-Output "opencode_config=pass"
$skillRes = Invoke-NativeSafe $launcher @("debug", "skill") -CaptureStdout
if ($skillRes.ExitCode -ne 0) { throw "SKILL load check failed." }
$skills = $skillRes.Output | ConvertFrom-Json
if (-not ($skills | Where-Object { $_.name -eq "openviking-graphify-code-retrieval" })) { throw "SKILL load check failed." }
Write-Output "skill_load=pass"

$openCodeDir = if ($env:OPENCODE_CONFIG_DIR) { $env:OPENCODE_CONFIG_DIR } else { Join-Path $HOME ".config\opencode" }
$remediation = "Run: npm.cmd --prefix `"$openCodeDir`" install --save --save-exact --package-lock=true `"@opencode-ai/plugin@1.18.1`""
$pluginDir = Join-Path $openCodeDir "node_modules\@opencode-ai\plugin"
$pkgPath = Join-Path $openCodeDir "package.json"
$lockPath = Join-Path $openCodeDir "package-lock.json"
if (-not (Test-Path -LiteralPath $pluginDir -PathType Container)) {
    throw "Missing OpenCode plugin directory: $pluginDir. $remediation"
}
if (-not (Test-Path -LiteralPath $pkgPath -PathType Leaf) -or -not (Test-Path -LiteralPath $lockPath -PathType Leaf)) {
    throw "Missing OpenCode package.json or package-lock.json in $openCodeDir. $remediation"
}
$venvPython = Join-Path $venv "Scripts\python.exe"
$pythonExe = if (Test-Path -LiteralPath $venvPython -PathType Leaf) { $venvPython } else { "python" }
$lockCheckScript = "import json, pathlib, sys; d = pathlib.Path(sys.argv[1]); pkg = json.loads((d / 'package.json').read_text(encoding='utf-8-sig')); lock = json.loads((d / 'package-lock.json').read_text(encoding='utf-8-sig')); fields = ('dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'); expected = {'@opencode-ai/plugin'}; [expected.update((pkg.get(f) or {}).keys()) for f in fields]; root = (lock.get('packages') or {}).get('') or {}; locked = set(); [locked.update((root.get(f) or {}).keys()) for f in fields]; missing = sorted(expected - locked); sys.exit(', '.join(missing) if missing else 0)"
$lockRes = Invoke-NativeSafe $pythonExe @("-c", $lockCheckScript, $openCodeDir) -CaptureStdout
if ($lockRes.ExitCode -ne 0) {
    throw "OpenCode package-lock.json in $openCodeDir is invalid or incomplete. $remediation"
}
Write-Output "opencode_plugin_lockfile=pass"

$resolvedProfile = $ToolProfile
if ($resolvedProfile -eq "auto") {
    $ovToolFile = Join-Path $openCodeDir "tools\ov.ts"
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
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $toolOut = & $launcher debug agent build --tool ov_call --params $paramsArg 2>$null
        $toolExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($toolExit -ne 0) { throw "OpenCode ov_call check failed." }
    $outer = $toolOut | ConvertFrom-Json
} else {
    $paramsJson = $beginInput | ConvertTo-Json -Depth 5 -Compress
    $paramsArg = if ($PSVersionTable.PSVersion.Major -lt 7) { $paramsJson -replace '"', '\"' } else { $paramsJson }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $toolOut = & $launcher debug agent build --tool ov_begin --params $paramsArg 2>$null
        $toolExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($toolExit -ne 0) { throw "OpenCode ov_begin check failed." }
    $outer = $toolOut | ConvertFrom-Json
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
        $docRes = Invoke-NativeSafe (Join-Path $venv "Scripts\openviking-server.exe") @("doctor", "--config", (Join-Path $HOME ".openviking\ov.conf"))
        $doctorExitCode = $docRes.ExitCode
    } finally {
        [Environment]::SetEnvironmentVariable("OPENVIKING_ARK_API_KEY", $previousKey, "Process")
        [Environment]::SetEnvironmentVariable("LITELLM_LOCAL_MODEL_COST_MAP", $previousCostMap, "Process")
    }
    if ($doctorExitCode -ne 0) { throw "OpenViking embedding provider doctor failed." }
    Write-Output "embedding_provider_doctor=pass"
}
Write-Output "DEPLOYMENT_VERIFIED"
