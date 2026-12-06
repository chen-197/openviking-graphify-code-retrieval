[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet("health", "ls", "grep", "find", "read-window")]
    [string]$Command,
    [Parameter(Position = 1)][string]$RootOrUri,
    [Parameter(Position = 2)][string]$PatternOrStart,
    [Parameter(Position = 3)][int]$LimitOrEnd = 0,
    [string]$OvCli = $(
        if ($env:OPENVIKING_CLI) { $env:OPENVIKING_CLI }
        else { Join-Path $HOME ".local\share\openviking-venv\Scripts\ov.exe" }
    )
)

$ErrorActionPreference = "Stop"

function Invoke-OvJson([string[]]$Arguments) {
    $output = @(& $OvCli @Arguments 2>&1)
    if ($LASTEXITCODE -ne 0) {
        throw "OpenViking command failed ($LASTEXITCODE): $($output -join [Environment]::NewLine)"
    }
    $jsonLine = $output | Where-Object { $_ -is [string] -and $_.Trim().StartsWith("{") } | Select-Object -Last 1
    if (-not $jsonLine) { throw "OpenViking returned no JSON." }
    return ($jsonLine | ConvertFrom-Json)
}

switch ($Command) {
    "health" {
        & $OvCli health -o json
        exit $LASTEXITCODE
    }
    "ls" {
        if (-not $RootOrUri) { throw "root URI required" }
        & $OvCli ls $RootOrUri -o json
        exit $LASTEXITCODE
    }
    "grep" {
        if (-not $RootOrUri -or -not $PatternOrStart) { throw "root URI and pattern required" }
        $limit = if ($LimitOrEnd -gt 0) { $LimitOrEnd } else { 20 }
        & $OvCli grep $PatternOrStart -u $RootOrUri -n $limit -o json
        exit $LASTEXITCODE
    }
    "find" {
        if (-not $RootOrUri -or -not $PatternOrStart) { throw "root URI and query required" }
        $limit = if ($LimitOrEnd -gt 0) { $LimitOrEnd } else { 10 }
        & $OvCli find $PatternOrStart --context-type resource -u $RootOrUri -n $limit -o json
        exit $LASTEXITCODE
    }
    "read-window" {
        if (-not $RootOrUri -or -not $PatternOrStart -or $LimitOrEnd -lt 1) {
            throw "resource URI, start line, and end line required"
        }
        $start = [int]$PatternOrStart
        if ($start -lt 1 -or $LimitOrEnd -lt $start) { throw "invalid line range" }
        $document = Invoke-OvJson @("read", $RootOrUri, "-o", "json")
        $lines = [string]$document.result -split "`r?`n"
        $last = [Math]::Min($LimitOrEnd, $lines.Count)
        if ($start -le $last) {
            Write-Output (($lines[($start - 1)..($last - 1)]) -join [Environment]::NewLine)
        }
    }
}
