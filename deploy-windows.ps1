[CmdletBinding()]
param(
    [string]$OpenVikingVersion = "0.4.15",
    [string]$OpenCodeVersion = "1.18.1",
    [string]$PypiIndex = "https://mirrors.aliyun.com/pypi/simple/",
    [string]$NpmRegistry = "https://registry.npmmirror.com",
    [string]$OpenVikingArkApiBase = "https://ark.cn-beijing.volces.com/api/coding/v3",
    [string]$OpenVikingEmbeddingModel = "doubao-embedding-vision",
    [string]$OpenVikingVlmModel = "",
    [string]$OpenVikingVlmApiBase = "",
    [ValidateSet("en", "zh-CN")][string]$OpenVikingLanguage = "zh-CN",
    [string]$OpenVikingProxyUrl = "",
    [string]$SkillSource = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
$scriptRoot = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }
if (-not $SkillSource) {
    $SkillSource = Join-Path $scriptRoot "openviking-graphify-code-retrieval"
}

function Write-Utf8NoBom([string]$Path, [string]$Content) {
    [IO.File]::WriteAllText($Path, $Content, [Text.UTF8Encoding]::new($false))
}

function Invoke-NativeChecked {
    param([string]$FilePath, [string[]]$Arguments = @(), [switch]$CaptureStdout)
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        if ($CaptureStdout) {
            $output = & $FilePath @Arguments 2>$null
            return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $output }
        } else {
            & $FilePath @Arguments
            return [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $null }
        }
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

if (-not [Environment]::Is64BitOperatingSystem) { throw "The pinned Windows installer requires x86_64 Windows." }
foreach ($name in @("python", "git", "rg")) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "Missing dependency: $name" }
}
$npmCommand = Get-Command "npm.cmd" -ErrorAction SilentlyContinue
if (-not $npmCommand) {
    $portableNpm = Get-ChildItem -LiteralPath (Join-Path $HOME ".local\share") -Directory -Filter "node-v*-win-x64" -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { Join-Path $_.FullName "npm.cmd" } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
    if ($portableNpm) {
        $env:PATH = "$(Split-Path $portableNpm -Parent);$env:PATH"
        $npmCommand = Get-Item -LiteralPath $portableNpm
    }
}
if (-not $npmCommand) { throw "Missing dependency: npm.cmd" }
$npm = if ($npmCommand.PSObject.Properties.Name -contains "Source") { $npmCommand.Source } else { $npmCommand.FullName }
if ($OpenVikingProxyUrl.Contains("`n") -or $OpenVikingProxyUrl.Contains("`r")) {
    throw "OpenVikingProxyUrl must be a single-line URL."
}

$venv = Join-Path $HOME ".local\share\openviking-venv"
$localBin = Join-Path $HOME ".local\bin"
$configDir = Join-Path $HOME ".openviking"
$openCodeDir = Join-Path $HOME ".config\opencode"
$openCodeRuntime = Join-Path $HOME ".local\share\opencode-runtime"
$skillTarget = Join-Path $openCodeDir "skills\openviking-graphify-code-retrieval"
$legacySkillTarget = Join-Path $openCodeDir "skills\openviking-code-map"
$skillBackupDir = Join-Path $openCodeDir "skill-backups"
foreach ($directory in @($localBin, (Split-Path $venv), $configDir, $openCodeDir, $openCodeRuntime)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$python = Join-Path $venv "Scripts\python.exe"
$ov = Join-Path $venv "Scripts\ov.exe"
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    $res = Invoke-NativeChecked "python" @("-m", "venv", $venv)
    if ($res.ExitCode -ne 0) { throw "Unable to create the OpenViking virtual environment." }
}
$previousPipConfig = $env:PIP_CONFIG_FILE
try {
    # An isolated venv must not inherit machine-wide extra indexes or trusted hosts.
    $env:PIP_CONFIG_FILE = "nul"
    $res = Invoke-NativeChecked $python @("-m", "pip", "install", "--disable-pip-version-check", "--quiet", "--upgrade", "openviking==$OpenVikingVersion", "--index-url", $PypiIndex, "--timeout", "30")
    if ($res.ExitCode -ne 0) { throw "OpenViking installation failed." }
} finally {
    if ($null -eq $previousPipConfig) { Remove-Item Env:PIP_CONFIG_FILE -ErrorAction SilentlyContinue }
    else { $env:PIP_CONFIG_FILE = $previousPipConfig }
}

$res = Invoke-NativeChecked $npm @("--prefix", $openCodeRuntime, "install", "opencode-windows-x64@$OpenCodeVersion", "--registry", $NpmRegistry, "--fetch-timeout", "30000", "--fetch-retries", "3", "--no-audit", "--no-fund")
if ($res.ExitCode -ne 0) { throw "OpenCode Windows runtime installation failed." }
$installedOpenCode = Get-ChildItem -LiteralPath (Join-Path $openCodeRuntime "node_modules\opencode-windows-x64") -Filter "opencode.exe" -Recurse -File | Select-Object -First 1
if (-not $installedOpenCode) { throw "The OpenCode package did not contain opencode.exe." }
Copy-Item -LiteralPath $installedOpenCode.FullName -Destination (Join-Path $localBin "opencode.exe") -Force

$openCodePackage = Join-Path $openCodeDir "package.json"
if (-not (Test-Path -LiteralPath $openCodePackage -PathType Leaf)) {
    $package = [ordered]@{ private = $true; type = "module" }
    Write-Utf8NoBom $openCodePackage (($package | ConvertTo-Json -Depth 3) + "`n")
}
$res = Invoke-NativeChecked $npm @("--prefix", $openCodeDir, "install", "@opencode-ai/plugin@$OpenCodeVersion", "--save", "--save-exact", "--package-lock=true", "--registry", $NpmRegistry, "--fetch-timeout", "30000", "--fetch-retries", "3", "--no-audit", "--no-fund")
if ($res.ExitCode -ne 0) { throw "OpenCode plugin dependency installation failed." }
$openCodePluginDir = Join-Path $openCodeDir "node_modules\@opencode-ai\plugin"
$openCodeLockPath = Join-Path $openCodeDir "package-lock.json"
if (-not (Test-Path -LiteralPath $openCodePluginDir -PathType Container)) { throw "Missing installed OpenCode plugin directory: $openCodePluginDir" }
if (-not (Test-Path -LiteralPath $openCodeLockPath -PathType Leaf)) { throw "Missing OpenCode package-lock.json: $openCodeLockPath" }
# PowerShell 5.1 ConvertFrom-Json rejects empty-string JSON keys like packages."",
# so validate the package.json vs package-lock.json invariant with Python.
$lockCheckScript = "import json, pathlib, sys; d = pathlib.Path(sys.argv[1]); pkg = json.loads((d / 'package.json').read_text(encoding='utf-8-sig')); lock = json.loads((d / 'package-lock.json').read_text(encoding='utf-8-sig')); fields = ('dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'); expected = {'@opencode-ai/plugin'}; [expected.update((pkg.get(f) or {}).keys()) for f in fields]; root = (lock.get('packages') or {}).get('') or {}; locked = set(); [locked.update((root.get(f) or {}).keys()) for f in fields]; missing = sorted(expected - locked); sys.exit(', '.join(missing) if missing else 0)"
$lockRes = Invoke-NativeChecked $python @("-c", $lockCheckScript, $openCodeDir) -CaptureStdout
if ($lockRes.ExitCode -ne 0) {
    throw "OpenCode package-lock.json validation failed for $openCodeDir."
}

New-Item -ItemType Directory -Path $skillBackupDir -Force | Out-Null
$skillBackupStamp = Get-Date -Format 'yyyyMMddHHmmss'
foreach ($existingSkill in @($skillTarget, $legacySkillTarget)) {
    if (Test-Path -LiteralPath $existingSkill) {
        $baseBackup = Join-Path $skillBackupDir ((Split-Path $existingSkill -Leaf) + "-$skillBackupStamp")
        $backup = $baseBackup
        $suffix = 1
        while (Test-Path -LiteralPath $backup) {
            $backup = "$baseBackup-$suffix"
            $suffix++
        }
        Move-Item -LiteralPath $existingSkill -Destination $backup
    }
}
& (Join-Path $SkillSource "scripts\install-opencode-tools.ps1") -SkillSource $SkillSource -ConfigDir $openCodeDir

$ovConfigPath = Join-Path $configDir "ov.conf"
$providerStatus = "unconfigured"
if (Test-Path -LiteralPath $ovConfigPath -PathType Leaf) {
    $providerStatus = "preserved-existing"
} elseif ($env:OPENVIKING_ARK_API_KEY) {
    # Backward-compatible optional preset. Other providers are configured with
    # `openviking-server init` or a user-supplied ov.conf and are never overwritten.
    $ovConfig = [ordered]@{
        storage = [ordered]@{ workspace = (Join-Path $HOME ".local\share\openviking\data") }
        embedding = [ordered]@{
            max_concurrent = 1; max_retries = 3; text_source = "content_only"; max_input_tokens = 4096
            dense = [ordered]@{
                provider = "volcengine"; api_base = $OpenVikingArkApiBase; api_key = '$OPENVIKING_ARK_API_KEY'
                model = $OpenVikingEmbeddingModel; dimension = 1024; input = "multimodal"; batch_size = 16
            }
        }
    }
    if ($OpenVikingVlmModel) {
        $vlmApiBase = if ($OpenVikingVlmApiBase) { $OpenVikingVlmApiBase } else { $OpenVikingArkApiBase }
        $ovConfig.vlm = [ordered]@{
            provider = "volcengine"; api_base = $vlmApiBase; api_key = '$OPENVIKING_ARK_API_KEY'; model = $OpenVikingVlmModel
            temperature = 0.0; thinking = $false; max_concurrent = 1; max_retries = 3; max_tokens = 2048
        }
    }
    Write-Utf8NoBom $ovConfigPath (($ovConfig | ConvertTo-Json -Depth 10) + "`n")
    $providerStatus = "volcengine-preset"
}
Write-Utf8NoBom (Join-Path $configDir "ovcli.conf") (([ordered]@{
    url = "http://127.0.0.1:1933"; timeout = 180; output = "json"; show_progress = $false
} | ConvertTo-Json -Depth 3) + "`n")
Write-Utf8NoBom (Join-Path $configDir "proxy.json") (([ordered]@{ url = $OpenVikingProxyUrl } | ConvertTo-Json) + "`n")

if ($env:OPENVIKING_ARK_API_KEY) {
    $secureKey = ConvertTo-SecureString $env:OPENVIKING_ARK_API_KEY -AsPlainText -Force
    $credential = [Management.Automation.PSCredential]::new("OPENVIKING_ARK_API_KEY", $secureKey)
    $credential | Export-Clixml -LiteralPath (Join-Path $configDir "ark-key.clixml") -Force
}
$prevEapLang = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    & $ov language $OpenVikingLanguage | Out-Null
    $langExit = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevEapLang
}
if ($langExit -ne 0) { throw "Unable to initialize the OpenViking display language." }

Copy-Item -LiteralPath (Join-Path $scriptRoot "runtime\openviking-ready.ps1") -Destination (Join-Path $localBin "openviking-ready.ps1") -Force
Copy-Item -LiteralPath (Join-Path $scriptRoot "runtime\opencode-openviking.ps1") -Destination (Join-Path $localBin "opencode-openviking.ps1") -Force

$providerConfigured = Test-Path -LiteralPath $ovConfigPath -PathType Leaf
if ($providerConfigured) {
    & (Join-Path $localBin "openviking-ready.ps1") | Out-Null
}
$env:OPENCODE_DISABLE_MODELS_FETCH = "true"
$env:OPENVIKING_CLI = $ov
$savedOpenVikingKey = $env:OPENVIKING_ARK_API_KEY
Remove-Item Env:OPENVIKING_ARK_API_KEY -ErrorAction SilentlyContinue
try {
    $openCodeLauncher = if ($providerConfigured) {
        Join-Path $localBin "opencode-openviking.ps1"
    } else {
        Join-Path $localBin "opencode.exe"
    }
    $skillRes = Invoke-NativeChecked $openCodeLauncher @("debug", "skill") -CaptureStdout
    $skillJson = $skillRes.Output
    $openCodeExitCode = $skillRes.ExitCode
} finally {
    $env:OPENVIKING_ARK_API_KEY = $savedOpenVikingKey
}
if ($openCodeExitCode -ne 0) { throw "OpenCode could not load the installed SKILL." }
$skills = $skillJson | ConvertFrom-Json
if (-not ($skills | Where-Object { $_.name -eq "openviking-graphify-code-retrieval" })) { throw "OpenCode did not discover openviking-graphify-code-retrieval." }

Write-Output "DEPLOYMENT_OK"
Write-Output "OPENCODE_AGENT_CONFIG=PRESERVED"
Write-Output "OPENVIKING_PROVIDER_CONFIG=$providerStatus"
if (-not $providerConfigured) {
    Write-Output "OPENVIKING_NEXT_STEP=Run '$venv\Scripts\openviking-server.exe init' to choose an embedding provider, including local or self-hosted options."
}
Write-Output "OPENVIKING_VLM=$(if ($providerStatus -eq 'volcengine-preset' -and $OpenVikingVlmModel) { $OpenVikingVlmModel } elseif ($providerStatus -eq 'preserved-existing') { 'preserved' } else { 'disabled' })"
Write-Output "Start the existing Agent with: & '$localBin\opencode-openviking.ps1'"
