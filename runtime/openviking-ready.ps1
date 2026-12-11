[CmdletBinding()]
param(
    [int]$TimeoutSeconds = 45,
    [string]$ConfigDir = (Join-Path $HOME ".openviking"),
    [string]$VenvDir = (Join-Path $HOME ".local\share\openviking-venv")
)

$ErrorActionPreference = "Stop"
$ov = Join-Path $VenvDir "Scripts\ov.exe"
$server = Join-Path $VenvDir "Scripts\openviking-server.exe"
$config = Join-Path $ConfigDir "ov.conf"
$credentialFile = Join-Path $ConfigDir "ark-key.clixml"
$pidFile = Join-Path $ConfigDir "openviking.pid"
$logDir = Join-Path $ConfigDir "logs"

foreach ($required in @($ov, $server, $config)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing OpenViking runtime file: $required" }
}

function Get-LastJson([object[]]$Output) {
    $line = $Output | Where-Object { $_ -is [string] -and $_.Trim().StartsWith("{") } | Select-Object -Last 1
    if (-not $line) { return $null }
    try { return ($line | ConvertFrom-Json) } catch { return $null }
}

function Start-OpenVikingProcess {
    $environmentNames = @(
        "OPENVIKING_ARK_API_KEY", "LITELLM_LOCAL_MODEL_COST_MAP",
        "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"
    )
    $previousEnvironment = @{}
    foreach ($name in $environmentNames) {
        $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
    }

    try {
        if (Test-Path -LiteralPath $credentialFile -PathType Leaf) {
            $credential = Import-Clixml -LiteralPath $credentialFile
            $env:OPENVIKING_ARK_API_KEY = $credential.GetNetworkCredential().Password
        }
        if (-not $env:LITELLM_LOCAL_MODEL_COST_MAP) { $env:LITELLM_LOCAL_MODEL_COST_MAP = "True" }
        $proxyFile = Join-Path $ConfigDir "proxy.json"
        if (Test-Path -LiteralPath $proxyFile -PathType Leaf) {
            $proxy = Get-Content -LiteralPath $proxyFile -Raw | ConvertFrom-Json
            if ($proxy.url) {
                $env:HTTP_PROXY = [string]$proxy.url
                $env:HTTPS_PROXY = [string]$proxy.url
                $env:NO_PROXY = "127.0.0.1,localhost"
            }
        }

        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
        $quotedConfig = '"' + $config.Replace('"', '\"') + '"'
        $process = Start-Process -FilePath $server `
            -ArgumentList @("--config", $quotedConfig, "--host", "127.0.0.1", "--port", "1933") `
            -RedirectStandardOutput (Join-Path $logDir "server.stdout.log") `
            -RedirectStandardError (Join-Path $logDir "server.stderr.log") `
            -WindowStyle Hidden -PassThru
        [IO.File]::WriteAllText($pidFile, [string]$process.Id, [Text.UTF8Encoding]::new($false))
    } finally {
        foreach ($name in $environmentNames) {
            [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], "Process")
        }
    }
}

function Test-RecordedOpenVikingProcess {
    if (-not (Test-Path -LiteralPath $pidFile -PathType Leaf)) { return $false }

    $recordedPid = 0
    if (-not [int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$recordedPid)) {
        return $false
    }

    $recordedProcess = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
    if ($null -eq $recordedProcess) { return $false }

    try {
        $expectedPath = [IO.Path]::GetFullPath($server)
        $actualPath = [IO.Path]::GetFullPath($recordedProcess.Path)
        return [string]::Equals($actualPath, $expectedPath, [StringComparison]::OrdinalIgnoreCase)
    } catch {
        # A live but inaccessible or unrelated process must not suppress server startup.
        return $false
    }
}

function Test-Ready {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $healthOutput = @(& $ov health -o json 2>$null)
        if ($LASTEXITCODE -ne 0) { return $false }
        $health = Get-LastJson $healthOutput
        if (-not $health) { return $false }
        $grepOutput = @(& $ov grep "__OPENVIKING_READY_PROBE_9f3c__" -u viking://resources -n 1 -o json 2>$null)
        if ($LASTEXITCODE -ne 0) { return $false }
        $grep = Get-LastJson $grepOutput
        return $null -ne $grep -and $grep.ok -eq $true
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

if (-not (Test-Ready)) {
    if (-not (Test-RecordedOpenVikingProcess)) {
        Start-OpenVikingProcess
    }
}

$readyCount = 0
$deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Ready) {
        $readyCount++
        if ($readyCount -ge 2) { Write-Output "OPENVIKING_READY"; exit 0 }
    } else {
        $readyCount = 0
    }
    Start-Sleep -Seconds 1
}

throw "OpenViking health or grep endpoint did not become ready within $TimeoutSeconds seconds."
