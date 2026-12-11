[CmdletBinding()]
param(
    [string]$SkillSource = "",
    [string]$ConfigDir = $(
        if ($env:OPENCODE_CONFIG_DIR) { $env:OPENCODE_CONFIG_DIR }
        else { Join-Path $HOME ".config\opencode" }
    ),
    [switch]$EnableAuditTools,
    [ValidateSet('retrieval','lazy')][string]$ToolProfile = $(
        if ($env:OPENVIKING_TOOL_PROFILE) { $env:OPENVIKING_TOOL_PROFILE } else { 'retrieval' }
    )
)

$ErrorActionPreference = "Stop"
$scriptRoot = if ($PSScriptRoot) { $PSScriptRoot } elseif ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { (Get-Location).Path }
if (-not $SkillSource) {
    $SkillSource = Join-Path $scriptRoot ".."
}
$auditEnabled = $EnableAuditTools -or $env:OPENVIKING_AUDIT_TOOLS -eq "1"
if ($ToolProfile -notin @('retrieval','lazy')) { throw 'Unsupported OpenViking tool profile' }
if ($ToolProfile -eq 'lazy' -and ($auditEnabled -or $env:OPENVIKING_AGENT_GUARDS -eq '1')) {
    throw 'Lazy retrieval cannot be combined with audit tools or legacy Agent guards'
}
$source = (Resolve-Path -LiteralPath $SkillSource).Path
$target = Join-Path $ConfigDir "skills\openviking-graphify-code-retrieval"
$legacyTarget = Join-Path $ConfigDir "skills\openviking-code-map"

if (-not (Test-Path -LiteralPath (Join-Path $source "SKILL.md") -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $source "scripts\ov.ts") -PathType Leaf)) {
    throw "Invalid OpenViking skill source: $source"
}

$sourceFull = [IO.Path]::GetFullPath($source).TrimEnd('\', '/')
$targetFull = [IO.Path]::GetFullPath($target).TrimEnd('\', '/')
if (-not $sourceFull.Equals($targetFull, [StringComparison]::OrdinalIgnoreCase)) {
    $backupRoot = Join-Path $ConfigDir "skill-backups"
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    $timestamp = Get-Date -Format 'yyyyMMddHHmmss'
    foreach ($existing in @($target, $legacyTarget)) {
        if (Test-Path -LiteralPath $existing) {
            $baseBackup = Join-Path $backupRoot ((Split-Path $existing -Leaf) + "-$timestamp")
            $backup = $baseBackup
            $suffix = 1
            while (Test-Path -LiteralPath $backup) {
                $backup = "$baseBackup-$suffix"
                $suffix++
            }
            Move-Item -LiteralPath $existing -Destination $backup
        }
    }
}

$directories = @(
    (Join-Path $target "scripts"),
    (Join-Path $target "references"),
    (Join-Path $ConfigDir "tools"),
    (Join-Path $ConfigDir "plugins")
)
foreach ($directory in $directories) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

if (-not $sourceFull.Equals($targetFull, [StringComparison]::OrdinalIgnoreCase)) {
    $skillFiles = @(
        "SKILL.md",
        "scripts\ov.ts",
        "scripts\opencode-retrieval-tools.ts",
        "scripts\opencode-audit-tools.ts",
        "scripts\opencode-lazy-tools.ts",
        "scripts\lazy-tool-runtime.ts",
        "scripts\ov-read-transport.ts",
        "scripts\concept-pages.ts",
        "scripts\query-shape.ts",
        "scripts\python_ast_map.py",
        "scripts\structural_map.py",
        "scripts\graphify_incremental.py",
        "scripts\ov-code-context.sh",
        "scripts\ov-code-context.ps1",
        "scripts\install-opencode-tools.sh",
        "scripts\install-opencode-tools.ps1",
        "scripts\uninstall-opencode-tools.sh",
        "scripts\uninstall-opencode-tools.ps1",
        "scripts\openviking-budget.ts",
        "scripts\agent-guards.ts",
        "references\budget-calibration.md",
        "references\validation-strategy.md",
        "references\platform-support.md",
        "references\language-support.md",
        "references\routing-boundary.md",
        "references\native-search.md",
        "references\result-states.md",
        "references\evidence-paging.md",
        "references\retrieval-details.md"
    )
    foreach ($relative in $skillFiles) {
        $from = Join-Path $source $relative
        $to = Join-Path $target $relative
        if (-not (Test-Path -LiteralPath $from -PathType Leaf)) {
            throw "Required SKILL file is missing: $from"
        }
        Copy-Item -LiteralPath $from -Destination $to -Force
    }
}

$toolEntry = if ($ToolProfile -eq 'lazy') { "opencode-lazy-tools.ts" }
    elseif ($auditEnabled) { "opencode-audit-tools.ts" } else { "opencode-retrieval-tools.ts" }
$copies = @{
    (Join-Path $target "scripts\$toolEntry") = (Join-Path $ConfigDir "tools\ov.ts")
    (Join-Path $target "scripts\ov-read-transport.ts") = (Join-Path $ConfigDir "tools\ov-read-transport.ts")
    (Join-Path $target "scripts\concept-pages.ts") = (Join-Path $ConfigDir "tools\concept-pages.ts")
    (Join-Path $target "scripts\query-shape.ts") = (Join-Path $ConfigDir "tools\query-shape.ts")
    (Join-Path $target "scripts\python_ast_map.py") = (Join-Path $ConfigDir "tools\openviking-python-ast.py")
    (Join-Path $target "scripts\structural_map.py") = (Join-Path $ConfigDir "tools\openviking-structural-map.py")
    (Join-Path $target "scripts\graphify_incremental.py") = (Join-Path $ConfigDir "tools\graphify-incremental.py")
    (Join-Path $target "scripts\openviking-budget.ts") = (Join-Path $ConfigDir "plugins\openviking-budget.ts")
}
foreach ($entry in $copies.GetEnumerator()) {
    Copy-Item -LiteralPath $entry.Key -Destination $entry.Value -Force
}

Write-Output "INSTALLED_OPENVIKING_SKILL=$target"
Write-Output "INSTALLED_OPENVIKING_TOOLS=$(Join-Path $ConfigDir 'tools\ov.ts')"
Write-Output "INSTALLED_OPENVIKING_PLUGIN=$(Join-Path $ConfigDir 'plugins\openviking-budget.ts')"
Write-Output "OPENVIKING_TOOL_PROFILE=$(if ($ToolProfile -eq 'lazy') { 'lazy' } elseif ($auditEnabled) { 'retrieval+audit' } else { 'retrieval' })"
Write-Output "OPENVIKING_AGENT_GUARDS=Optional; disabled unless OPENVIKING_AGENT_GUARDS=1 at OpenCode startup"
if ($env:OPENVIKING_GRAPH_PATH) {
    Write-Output "CONFIGURED_OPENVIKING_GRAPH=$($env:OPENVIKING_GRAPH_PATH)"
} else {
    Write-Output "OPTIONAL_OPENVIKING_GRAPH=Auto-discovers graphify-out\graph.json; set OPENVIKING_GRAPH_PATH only to override"
}
