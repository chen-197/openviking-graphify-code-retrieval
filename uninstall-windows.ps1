[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$RemoveRuntime,
    [switch]$PurgeData,
    [switch]$Yes,
    [switch]$ForceSharedFiles,
    [string]$ConfigDir = $(
        if ($env:OPENCODE_CONFIG_DIR) { $env:OPENCODE_CONFIG_DIR }
        else { Join-Path $HOME ".config\opencode" }
    ),
    [string]$HomeDir = $HOME
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
if ($PurgeData -and -not $Yes) {
    throw "-PurgeData requires -Yes because it deletes indexes and credentials."
}
if ($PurgeData) { $RemoveRuntime = $true }

$homeFull = [IO.Path]::GetFullPath($HomeDir).TrimEnd('\', '/')
if ($homeFull -eq [IO.Path]::GetPathRoot($homeFull)) { throw "Refusing to use a filesystem root as HomeDir." }
$configFull = [IO.Path]::GetFullPath($ConfigDir).TrimEnd('\', '/')
$packageRoot = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }

function Remove-ExactTree {
    param([string]$Path, [string[]]$Allowed)
    $full = [IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
    $isAllowed = $Allowed | Where-Object { $full.Equals([IO.Path]::GetFullPath($_).TrimEnd('\', '/'), [StringComparison]::OrdinalIgnoreCase) }
    if (-not $isAllowed) { throw "Refusing unsafe recursive removal: $full" }
    if (-not (Test-Path -LiteralPath $full)) { Write-Output "NOT_FOUND $full"; return }
    if ($PSCmdlet.ShouldProcess($full, "Remove directory tree")) {
        Remove-Item -LiteralPath $full -Recurse -Force
        Write-Output "REMOVED_TREE $full"
    }
}

function Remove-OwnedRuntimeFile {
    param([string]$Installed, [string]$Source)
    if (-not (Test-Path -LiteralPath $Installed -PathType Leaf)) { Write-Output "NOT_FOUND $Installed"; return }
    $owned = (Test-Path -LiteralPath $Source -PathType Leaf) -and
        ((Get-FileHash -Algorithm SHA256 -LiteralPath $Installed).Hash -eq (Get-FileHash -Algorithm SHA256 -LiteralPath $Source).Hash)
    if (-not $ForceSharedFiles -and -not $owned) { Write-Output "PRESERVED_MODIFIED_OR_SHARED $Installed"; return }
    if ($PSCmdlet.ShouldProcess($Installed, "Remove package-owned runtime file")) {
        Remove-Item -LiteralPath $Installed -Force
        Write-Output "REMOVED $Installed"
    }
}

$installedUninstaller = Join-Path $configFull "skills\openviking-graphify-code-retrieval\scripts\uninstall-opencode-tools.ps1"
$sourceUninstaller = Join-Path $packageRoot "openviking-graphify-code-retrieval\scripts\uninstall-opencode-tools.ps1"
$uninstaller = if (Test-Path -LiteralPath $installedUninstaller -PathType Leaf) { $installedUninstaller } else { $sourceUninstaller }
if (-not (Test-Path -LiteralPath $uninstaller -PathType Leaf)) { throw "SKILL uninstaller not found." }
& $uninstaller -ConfigDir $configFull -ForceSharedFiles:$ForceSharedFiles -WhatIf:$WhatIfPreference

if ($RemoveRuntime) {
    $openVikingConfig = Join-Path $homeFull ".openviking"
    $pidFile = Join-Path $openVikingConfig "openviking.pid"
    if (Test-Path -LiteralPath $pidFile -PathType Leaf) {
        $serverPid = 0
        if ([int]::TryParse((Get-Content -LiteralPath $pidFile -Raw).Trim(), [ref]$serverPid)) {
            $server = Get-CimInstance Win32_Process -Filter "ProcessId=$serverPid" -ErrorAction SilentlyContinue
            if ($server -and $server.CommandLine -like "*openviking-server*") {
                if ($PSCmdlet.ShouldProcess("PID $serverPid", "Stop OpenViking server")) {
                    Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue
                    Wait-Process -Id $serverPid -Timeout 10 -ErrorAction SilentlyContinue
                }
            } elseif ($server) {
                Write-Output "PRESERVED_UNRELATED_PROCESS PID=$serverPid"
            }
        }
        if ($PSCmdlet.ShouldProcess($pidFile, "Remove stale OpenViking PID file")) { Remove-Item -LiteralPath $pidFile -Force }
    }

    $venv = Join-Path $homeFull ".local\share\openviking-venv"
    $venvPrefix = ([IO.Path]::GetFullPath($venv).TrimEnd('\', '/')) + '\'
    $venvServers = @(Get-CimInstance Win32_Process -Filter "Name='openviking-server.exe'" -ErrorAction SilentlyContinue | Where-Object {
        $_.ExecutablePath -and ([IO.Path]::GetFullPath($_.ExecutablePath)).StartsWith($venvPrefix, [StringComparison]::OrdinalIgnoreCase)
    })
    foreach ($srvProc in $venvServers) {
        if ($PSCmdlet.ShouldProcess("PID $($srvProc.ProcessId)", "Stop OpenViking runtime server")) {
            Stop-Process -Id ([int]$srvProc.ProcessId) -Force -ErrorAction SilentlyContinue
            Wait-Process -Id ([int]$srvProc.ProcessId) -Timeout 10 -ErrorAction SilentlyContinue
        }
    }

    foreach ($name in @("openviking-ready.ps1", "opencode-openviking.ps1")) {
        Remove-OwnedRuntimeFile `
            -Installed (Join-Path $homeFull ".local\bin\$name") `
            -Source (Join-Path $packageRoot "runtime\$name")
    }
    Remove-ExactTree -Path $venv -Allowed @($venv)
}

if ($PurgeData) {
    $config = Join-Path $homeFull ".openviking"
    $data = Join-Path $homeFull ".local\share\openviking"
    Remove-ExactTree -Path $config -Allowed @($config)
    Remove-ExactTree -Path $data -Allowed @($data)
}

Write-Output "UNINSTALL_WINDOWS_OK"
Write-Output "PRESERVED=Repositories, external .knowledge-graph directories, skill-backups, shared OpenCode configuration, runtime and executable"
