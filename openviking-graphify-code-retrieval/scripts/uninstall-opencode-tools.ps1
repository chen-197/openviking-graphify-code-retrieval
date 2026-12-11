[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$ConfigDir = $(
        if ($env:OPENCODE_CONFIG_DIR) { $env:OPENCODE_CONFIG_DIR }
        else { Join-Path $HOME ".config\opencode" }
    ),
    [switch]$ForceSharedFiles
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$configFull = [IO.Path]::GetFullPath($ConfigDir).TrimEnd('\', '/')
if ($configFull -eq [IO.Path]::GetPathRoot($configFull)) {
    throw "Refusing to use a filesystem root as the OpenCode configuration directory."
}
$skillDir = Join-Path $configFull "skills\openviking-graphify-code-retrieval"
$expectedSkillDir = [IO.Path]::GetFullPath((Join-Path $configFull "skills\openviking-graphify-code-retrieval")).TrimEnd('\', '/')
if (-not ([IO.Path]::GetFullPath($skillDir).TrimEnd('\', '/')).Equals($expectedSkillDir, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Unsafe SKILL path: $skillDir"
}
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }
$fallbackSkillDir = Split-Path -Parent $scriptDir

function Get-OwnedFileHash {
    param([string]$Path)
    # Avoid relying on module auto-loading when invoked from another PowerShell host.
    $stream = [IO.File]::OpenRead($Path)
    $algorithm = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($algorithm.ComputeHash($stream)) }
    finally { $algorithm.Dispose(); $stream.Dispose() }
}

function Remove-OwnedSharedFile {
    param([string]$Installed, [string[]]$Source)

    if (-not (Test-Path -LiteralPath $Installed -PathType Leaf)) {
        Write-Output "NOT_FOUND $Installed"
        return
    }
    $owned = $false
    foreach ($candidate in $Source) {
        if ((Test-Path -LiteralPath $candidate -PathType Leaf) -and
            (Get-OwnedFileHash -Path $Installed) -eq
            (Get-OwnedFileHash -Path $candidate)) {
            $owned = $true
            break
        }
    }
    if (-not $ForceSharedFiles -and -not $owned) {
        Write-Output "PRESERVED_MODIFIED_OR_SHARED $Installed"
        return
    }
    if ($PSCmdlet.ShouldProcess($Installed, "Remove SKILL-owned shared file")) {
        Remove-Item -LiteralPath $Installed -Force
        Write-Output "REMOVED $Installed"
    }
}

$sharedFiles = @(
    @{ Installed = "tools\ov.ts"; Source = @("scripts\ov.ts", "scripts\opencode-retrieval-tools.ts", "scripts\opencode-audit-tools.ts", "scripts\opencode-lazy-tools.ts") },
    @{ Installed = "tools\ov-read-transport.ts"; Source = "scripts\ov-read-transport.ts" },
    @{ Installed = "tools\concept-pages.ts"; Source = "scripts\concept-pages.ts" },
    @{ Installed = "tools\query-shape.ts"; Source = "scripts\query-shape.ts" },
    @{ Installed = "tools\openviking-python-ast.py"; Source = "scripts\python_ast_map.py" },
    @{ Installed = "tools\openviking-structural-map.py"; Source = "scripts\structural_map.py" },
    @{ Installed = "tools\graphify-incremental.py"; Source = "scripts\graphify_incremental.py" },
    @{ Installed = "plugins\openviking-budget.ts"; Source = "scripts\openviking-budget.ts" }
)
foreach ($entry in $sharedFiles) {
    $candidates = @($entry.Source | ForEach-Object { Join-Path $skillDir $_ })
    if ($fallbackSkillDir -and -not ([IO.Path]::GetFullPath($fallbackSkillDir).TrimEnd('\', '/')).Equals($expectedSkillDir, [StringComparison]::OrdinalIgnoreCase)) {
        $candidates += @($entry.Source | ForEach-Object { Join-Path $fallbackSkillDir $_ })
    }
    Remove-OwnedSharedFile `
        -Installed (Join-Path $configFull $entry.Installed) `
        -Source $candidates
}

if (Test-Path -LiteralPath $skillDir) {
    if ($PSCmdlet.ShouldProcess($skillDir, "Remove OpenViking-Graphify SKILL directory")) {
        Remove-Item -LiteralPath $skillDir -Recurse -Force
        Write-Output "REMOVED_TREE $skillDir"
    }
} else {
    Write-Output "NOT_FOUND $skillDir"
}

foreach ($directory in @((Join-Path $configFull "tools"), (Join-Path $configFull "plugins"), (Join-Path $configFull "skills"))) {
    if ((Test-Path -LiteralPath $directory -PathType Container) -and -not (Get-ChildItem -LiteralPath $directory -Force | Select-Object -First 1)) {
        if ($PSCmdlet.ShouldProcess($directory, "Remove empty directory")) {
            Remove-Item -LiteralPath $directory -Force
        }
    }
}

Write-Output "UNINSTALL_SKILL_OK"
Write-Output "PRESERVED=OpenViking indexes, Graphify graphs, repositories, credentials, skill-backups"
