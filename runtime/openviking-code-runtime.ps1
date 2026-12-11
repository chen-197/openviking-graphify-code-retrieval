param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'status', 'stop', 'restart', 'run', 'attach', 'logs', 'help')]
    [string]$Command = 'status',
    [ValidatePattern('^[A-Za-z0-9._-]+$')]
    [string]$Distro = 'Ubuntu-24.04',
    [string]$Repository = '',
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$OpenCodeArgs = @()
)

$ErrorActionPreference = 'Stop'
$stateDir = Join-Path $env:LOCALAPPDATA 'OpenVikingCodeMap'
$stateFile = Join-Path $stateDir ("keepalive-{0}.json" -f $Distro)
$stdoutLog = Join-Path $stateDir ("keepalive-{0}.out.log" -f $Distro)
$stderrLog = Join-Path $stateDir ("keepalive-{0}.err.log" -f $Distro)
$wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
function Invoke-WslCommand {
    param([string[]]$Arguments = @())
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $wsl @Arguments
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
}
$prevEapHome = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    $linuxHome = ((& $wsl -d $Distro -- sh -lc 'printf %s "$HOME"' 2>$null) | Out-String).Trim()
    $homeExitCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevEapHome
}
if ($homeExitCode -ne 0 -or -not $linuxHome.StartsWith('/')) {
    throw "Unable to resolve the default Linux home for $Distro."
}
$linuxRuntime = "$linuxHome/.local/bin/openviking-code-runtime"
$linuxKeepalive = "$linuxHome/.local/bin/openviking-code-keepalive"

function Invoke-WslRuntime {
    param([string[]]$RuntimeArguments = @())
    $rtArgs = @('-d', $Distro, '--', $linuxRuntime) + $RuntimeArguments
    $rc = Invoke-WslCommand -Arguments $rtArgs
    if ($rc -ne 0) {
        throw "WSL runtime command failed with exit code $rc."
    }
}

function Get-KeepaliveProcess {
    if (-not (Test-Path -LiteralPath $stateFile)) { return $null }
    try {
        $state = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
        $process = Get-Process -Id ([int]$state.pid) -ErrorAction Stop
        if ($process.ProcessName -notin @('wsl', 'wslhost')) { return $null }
        return $process
    } catch {
        return $null
    }
}

function Start-RuntimeHost {
    $existing = Get-KeepaliveProcess
    if ($existing) {
        Invoke-WslRuntime -RuntimeArguments @('start')
        Write-Output "WSL_KEEPALIVE_REUSED pid=$($existing.Id) distro=$Distro"
        return
    }

    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
    $startParameters = @{
        FilePath = $wsl
        ArgumentList = @('-d', $Distro, '--', $linuxKeepalive)
        WindowStyle = 'Hidden'
        PassThru = $true
        RedirectStandardOutput = $stdoutLog
        RedirectStandardError = $stderrLog
    }
    $process = Start-Process @startParameters
    [IO.File]::WriteAllText(
        $stateFile,
        (([ordered]@{ pid = $process.Id; distro = $Distro; started = [DateTimeOffset]::Now.ToString('o') } | ConvertTo-Json) + "`n"),
        [Text.UTF8Encoding]::new($false)
    )

    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 500
        try {
            Invoke-WslRuntime -RuntimeArguments @('status') *> $null
            Write-Output "WSL_KEEPALIVE_READY pid=$($process.Id) distro=$Distro"
            Invoke-WslRuntime -RuntimeArguments @('status')
            return
        } catch {
            if ($process.HasExited) { break }
        }
    }

    if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force }
    $detail = if (Test-Path -LiteralPath $stderrLog) { Get-Content -LiteralPath $stderrLog -Tail 40 | Out-String } else { '' }
    throw "WSL keepalive did not become ready.`n$detail"
}

function Stop-RuntimeHost {
    try { Invoke-WslRuntime -RuntimeArguments @('stop') } catch { }
    $process = Get-KeepaliveProcess
    if ($process) {
        Stop-Process -Id $process.Id -Force
        try { Wait-Process -Id $process.Id -Timeout 10 -ErrorAction SilentlyContinue } catch { }
    }
    if (Test-Path -LiteralPath $stateFile) { Remove-Item -LiteralPath $stateFile -Force }
    Write-Output "WSL_KEEPALIVE_STOPPED distro=$Distro"
}

switch ($Command) {
    'start' { Start-RuntimeHost }
    'status' {
        $process = Get-KeepaliveProcess
        Write-Output ("wsl_keepalive={0}" -f $(if ($process) { "active pid=$($process.Id)" } else { 'inactive' }))
        Invoke-WslRuntime -RuntimeArguments @('status')
    }
    'stop' { Stop-RuntimeHost }
    'restart' { Stop-RuntimeHost; Start-RuntimeHost }
    'run' {
        if (-not $Repository) { throw '-Repository is required for run.' }
        Start-RuntimeHost
        $arguments = @('run', '--dir', $Repository) + $OpenCodeArgs
        Invoke-WslRuntime -RuntimeArguments $arguments
    }
    'attach' {
        Start-RuntimeHost
        $attachRc = Invoke-WslCommand -Arguments (@('-d', $Distro, '--', $linuxRuntime, 'attach') + $OpenCodeArgs)
        if ($attachRc -ne 0) { throw "OpenCode attach failed with exit code $attachRc." }
    }
    'logs' { Invoke-WslRuntime -RuntimeArguments (@('logs') + $OpenCodeArgs) }
    'help' {
        @'
Usage:
  .\openviking-code-runtime.ps1 start [-Distro Ubuntu-24.04]
  .\openviking-code-runtime.ps1 status
  .\openviking-code-runtime.ps1 run -Repository /home/user/repo "prompt"
  .\openviking-code-runtime.ps1 attach
  .\openviking-code-runtime.ps1 logs [lines]
  .\openviking-code-runtime.ps1 stop

The hidden WSL host is created only by start/run/attach and is never registered
for Windows or WSL boot autostart.
'@
    }
}
