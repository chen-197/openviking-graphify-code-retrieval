#!/usr/bin/env python3
"""Validate the repository-independent SKILL release without project-result locks."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path, PurePosixPath


TEXT_SUFFIXES = {".md", ".py", ".ps1", ".sh", ".ts", ".json", ".yaml", ".yml", ".txt"}
CREDENTIAL_RE = re.compile(r"(?:ark-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9]{20,})")
SKILL_ID = "openviking-graphify-code-retrieval"
LEGACY_SKILL_ID = "openviking-code-map"
SKILL_TEXT_MAX_CHARS = 12_000
PRE_V458_RE = re.compile(r"v4\.(?:[0-4][0-9]|5[0-7])(?:\b|-dev)", re.IGNORECASE)
UNIVERSAL_ROOT_FILES = {
    "LICENSE",
    "README.md",
    "RELEASE-NOTES-V5.4.4.zh-CN.md",
    "RELEASE-MANIFEST.json",
    "TECHNICAL-WHITEPAPER.zh-CN.md",
    "deploy-windows.ps1",
    "deploy-linux.sh",
    "uninstall-windows.ps1",
    "uninstall-linux.sh",
    "validate-release.py",
    "verify-windows-deployment.ps1",
    "verify-linux-deployment.sh",
}


def files(root: Path) -> list[Path]:
    return sorted(
        path.relative_to(root)
        for path in root.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts and path.suffix.lower() != ".pyc"
    )


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--skill-source", type=Path, required=True)
    parser.add_argument("--universal", type=Path, required=True)
    parser.add_argument("--zip", type=Path)
    args = parser.parse_args()

    source = args.skill_source.resolve()
    universal = args.universal.resolve()
    target = universal / SKILL_ID
    assert source.is_dir() and target.is_dir()
    source_files = files(source)
    target_files = files(target)
    assert source_files == target_files
    assert all((source / relative).read_bytes() == (target / relative).read_bytes() for relative in source_files)
    skill_text = (source / "SKILL.md").read_text(encoding="utf-8")
    assert len(skill_text) <= SKILL_TEXT_MAX_CHARS
    assert re.search(rf"^name:\s*{re.escape(SKILL_ID)}\s*$", skill_text, re.MULTILINE)
    assert "Graphify" in skill_text and "OpenViking" in skill_text
    manifest = json.loads((universal / "RELEASE-MANIFEST.json").read_text(encoding="utf-8"))
    assert manifest["version"] == "5.4.4"
    assert manifest["skill_id"] == SKILL_ID
    assert manifest["license"] == "MIT"
    for relative, expected_hash in manifest["sha256"].items():
        assert sha256(universal / relative) == expected_hash, relative
    assert manifest["validation"]["five_repo_ab_full10"]["candidate_score"] == 44.0
    assert manifest["validation"]["ac01_fuzzy_benchmark"]["evidence_hits"] == "24/24"
    assert manifest["validation"]["ac02_multilang_isolation"]["languages"] == ["python", "typescript", "rust", "cpp"]
    assert manifest["validation"]["language_parsing_v531"]["valid_tested"] == 19
    assert manifest["validation"]["language_parsing_v531"]["broken_caught"] == 19
    assert manifest["validation"]["v532_convergence"]["offline_cases"] == 7
    assert manifest["validation"]["v532_convergence"]["v532_score"] == 42.0
    assert manifest["validation"]["v532_convergence"]["architecture_score"] == 24.0
    assert manifest["validation"]["v532_convergence"]["argument_errors"] == 0
    assert manifest["validation"]["v532_convergence"]["tool_errors"] == 0
    assert manifest["validation"]["v533_arch_purity"]["offline_cases"] == 12
    assert manifest["validation"]["v533_arch_purity"]["local_beats_native"] is True
    assert manifest["validation"]["v533_arch_purity"]["spdlog_arch_mean"] == 5.0
    assert manifest["validation"]["v533_arch_purity"]["lumen_local_mean"] == 3.0
    assert manifest["validation"]["v533_arch_purity"]["rich_arch_postfix_mean"] == 4.5
    assert manifest["validation"]["v533_arch_purity"]["input_tokens_delta_pct"] <= -18.0
    assert manifest["validation"]["v534_layout_speed"]["offline_cases"] == 7
    assert manifest["validation"]["v534_layout_speed"]["spdlog_arch_mean"] == 5.0
    assert manifest["validation"]["v534_layout_speed"]["jiuwenswarm_arch_mean"] >= 4.5
    assert manifest["validation"]["v534_layout_speed"]["input_tokens_delta_pct"] <= -25.0
    assert manifest["validation"]["v534_layout_speed"]["wall_delta_pct"] <= 2.0
    assert manifest["validation"]["v535_zero_err_variance"]["offline_cases"] == 9
    assert manifest["validation"]["v535_zero_err_variance"]["local_beats_native"] is True
    assert manifest["validation"]["v535_zero_err_variance"]["arch_all_min_ge_4"] is True
    assert manifest["validation"]["v535_zero_err_variance"]["input_tokens_delta_pct"] <= -15.0
    assert manifest["validation"]["v535_zero_err_variance"]["ov_call_components_filter_guard"] is True
    assert manifest["validation"]["v536_namespace_fallback"]["offline_cases"] == 11
    assert manifest["validation"]["v536_namespace_fallback"]["absent_default_root_redirect"] is True
    assert manifest["validation"]["v536_namespace_fallback"]["default_create_in_isolated_namespace"] is True
    assert manifest["validation"]["v536_namespace_fallback"]["missing_index_consent_preserved"] is True
    assert manifest["validation"]["v536_namespace_fallback"]["namespace_collision_guarded"] is True
    assert manifest["validation"]["v536_namespace_fallback"]["live_lumen_smoke_redirect"] is True
    assert manifest["validation"]["v537_perf_and_density"]["offline_cases"] == 15
    assert manifest["validation"]["v537_perf_and_density"]["http_ls_transport"] is True
    assert manifest["validation"]["v537_perf_and_density"]["graph_cache_size_and_inflight"] is True
    assert manifest["validation"]["v537_perf_and_density"]["ov_call_internal_parallel"] is True
    assert manifest["validation"]["v537_perf_and_density"]["large_repo_arch_density_threshold"] == 400
    assert manifest["validation"]["v537_perf_and_density"]["jiuwenswarm_arch_wall_delta_pct"] <= -40.0
    assert manifest["validation"]["v537_perf_and_density"]["jiuwenswarm_arch_tokens_delta_pct"] <= -70.0
    assert manifest["validation"]["v537_perf_and_density"]["skill_chars"] == 5044
    assert manifest["validation"]["v537_full_ab_3arm"]["new_runs"] == 60
    assert manifest["validation"]["v537_full_ab_3arm"]["preload_beats_native"] is True
    assert manifest["validation"]["v537_full_ab_3arm"]["arch_aux_windows_60runs"] == 0
    assert manifest["validation"]["v537_full_ab_3arm"]["upstream_failures_60runs"] == 0
    assert manifest["validation"]["v538_friction_fixes"]["offline_cases"] == 20
    assert manifest["validation"]["v538_friction_fixes"]["ov_verify_soft_degrade"] is True
    assert manifest["validation"]["v538_friction_fixes"]["ov_grep_path_and_include"] is True
    assert manifest["validation"]["v538_friction_fixes"]["focused_single_symbol_delegation"] is True
    assert manifest["validation"]["v538_friction_fixes"]["aux_filter_non_aux_ge_1"] is True
    assert manifest["validation"]["v538_friction_fixes"]["large_repo_budget_broad_guarded"] is True
    assert manifest["validation"]["v538_friction_fixes"]["ov_errors_v538"] == 0
    assert manifest["validation"]["v538_friction_fixes"]["discovery_locks_v538"] == 0
    assert manifest["validation"]["v538_friction_fixes"]["arch_aux_windows_v538"] == 0
    assert manifest["validation"]["v538_friction_fixes"]["skill_chars"] == 5044
    assert manifest["validation"]["v539_entry_window_and_verify"]["offline_cases"] == 22
    assert manifest["validation"]["v539_entry_window_and_verify"]["second_hop_full_entry_handler"] is True
    assert manifest["validation"]["v539_entry_window_and_verify"]["windows_verifier_lazy_and_retrieval"] is True
    assert manifest["validation"]["v539_entry_window_and_verify"]["linux_verifier_lazy_and_retrieval"] is True
    assert manifest["validation"]["v539_entry_window_and_verify"]["windows_live_verify_lazy"] == "pass"
    assert manifest["validation"]["v539_entry_window_and_verify"]["skill_chars"] == 5044
    assert manifest["validation"]["v5310_large_repo_backbone"]["offline_cases"] == 25
    assert manifest["validation"]["v5310_large_repo_backbone"]["primary_core_seed_deep_bucketing"] is True
    assert manifest["validation"]["v5310_large_repo_backbone"]["dominant_package_root_filter"] is True
    assert manifest["validation"]["v5310_large_repo_backbone"]["core_backbone_map_zero_io"] is True
    assert manifest["validation"]["v5310_large_repo_backbone"]["concurrent_symbol_readiness_guard"] is True
    assert manifest["validation"]["v5310_large_repo_backbone"]["live_runs"] == 6
    assert manifest["validation"]["v5310_large_repo_backbone"]["ov_errors_v5310"] == 0
    assert manifest["validation"]["v5310_large_repo_backbone"]["arch_aux_windows_v5310"] == 0
    assert manifest["validation"]["v5310_large_repo_backbone"]["combined_wall_delta_pct"] <= -10.0
    assert manifest["validation"]["v5310_large_repo_backbone"]["blind_2task_v5310_mean"] >= manifest["validation"]["v5310_large_repo_backbone"]["blind_2task_baseline_mean"] - 0.34
    assert manifest["validation"]["v5310_large_repo_backbone"]["skill_chars"] == 5045
    assert manifest["validation"]["v5310_full_ab_3arm"]["new_runs"] == 60
    assert manifest["validation"]["v5310_full_ab_3arm"]["jiuwenswarm_clean_reruns"] == 12
    assert manifest["validation"]["v540_backbone_and_zero_err"]["offline_cases"] == 29
    assert manifest["validation"]["v540_backbone_and_zero_err"]["resolve_symbol_compat_fields"] is True
    assert manifest["validation"]["v540_backbone_and_zero_err"]["verify_range_context_lines_compat"] is True
    assert manifest["validation"]["v540_backbone_and_zero_err"]["backbone_dto_util_filtered"] is True
    assert manifest["validation"]["v540_backbone_and_zero_err"]["backbone_surfaces_agent_runtime"] is True
    assert manifest["validation"]["v540_backbone_and_zero_err"]["secondary_subsystems_summary_zero_io"] is True
    assert manifest["validation"]["v540_backbone_and_zero_err"]["preload_runs"] == 6
    assert manifest["validation"]["v540_backbone_and_zero_err"]["ov_errors_v540_preload"] == 0
    assert manifest["validation"]["v540_backbone_and_zero_err"]["arch_aux_windows_v540_preload"] == 0
    assert manifest["validation"]["v540_backbone_and_zero_err"]["preload_wall_s_v540"] <= 60.0
    assert manifest["validation"]["v540_backbone_and_zero_err"]["skill_chars"] == 5044
    assert manifest["validation"]["v542_full_ab_and_compat"]["unit_tests_passed"] == 39
    assert manifest["validation"]["v542_full_ab_and_compat"]["ps51_psscriptroot_fix"] is True
    assert manifest["validation"]["v542_full_ab_and_compat"]["cross_file_entry_caller_bridge"] is True
    assert manifest["validation"]["v542_full_ab_and_compat"]["compat_guards_count"] == 4
    assert manifest["validation"]["v542_full_ab_and_compat"]["jiuwenswarm_local_fact1_perfect_3_of_3"] is True
    assert manifest["validation"]["v542_full_ab_and_compat"]["ondemand_local5_beats_native"] is True
    assert manifest["validation"]["v542_full_ab_and_compat"]["preload_all10_range"] == 0.0
    assert manifest["validation"]["v542_full_ab_and_compat"]["arch5_ov_errors"] == 0
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["unit_tests_passed"] == 42
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["delegate_tail_truncation_hint"] is True
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["delegate_peer_methods_zero_io"] is True
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["verify_mixed_range_literal_compat"] is True
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["jiuwenswarm_local_ondemand_6run_ov_errors"] == 0
    assert manifest["validation"]["v543_delegate_tail_and_compat"]["jiuwenswarm_local_ondemand_6run_blind_mean"] == 3.8333
    assert isinstance(manifest["validation"]["new_model_calls"], int)
    assert manifest["validation"]["new_model_calls"] >= 0
    assert manifest["historical_model_baseline"]["applies_to_v5_source_hashes"] is False

    scanned = 0
    release_paths = [universal / name for name in UNIVERSAL_ROOT_FILES]
    release_paths.extend(path for path in target.rglob("*") if path.is_file())
    release_paths.extend(path for path in (universal / "runtime").iterdir() if path.is_file())
    for path in release_paths:
        if not path.is_file():
            continue
        if path.suffix.lower() not in TEXT_SUFFIXES and path.name != "LICENSE" and path.parent.name != "runtime":
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        assert not CREDENTIAL_RE.search(text), f"credential-like value in {path}"
        scanned += 1

    deployment = (universal / "deploy-linux.sh").read_text(encoding="utf-8")
    for command in ("python3", "curl", "jq", "npm", "rg", "sha256sum", "sha512sum", "systemctl"):
        assert command in deployment
    assert "Linux x86_64 only" in deployment
    assert "systemctl --user enable --now" not in deployment
    assert "systemctl --user disable openviking.service" in deployment
    assert "opencode serve --hostname 127.0.0.1" in deployment
    assert f'skills/{SKILL_ID}' in deployment
    assert f'skills/{LEGACY_SKILL_ID}' in deployment
    assert "skill-backups" in deployment
    runtime = (universal / "runtime/openviking-code-runtime").read_text(encoding="utf-8")
    for contract in ("start_runtime", "status_runtime", "stop_runtime", "run --attach", "global/health"):
        assert contract in runtime
    keepalive = (universal / "runtime/openviking-code-keepalive").read_text(encoding="utf-8")
    assert "while sleep 30" in keepalive
    host_runtime = (universal / "runtime/openviking-code-runtime.ps1").read_text(encoding="utf-8")
    for contract in ("Start-Process", "WindowStyle = 'Hidden'", "openviking-code-keepalive", "WSL_KEEPALIVE_STOPPED"):
        assert contract in host_runtime
    ready = (universal / "runtime/openviking-ready").read_text(encoding="utf-8")
    assert "jq -e '.result.healthy == true'" in ready
    assert "__OPENVIKING_READY_PROBE_9f3c__" not in ready
    assert "ready_count" in ready

    windows_deployment = (universal / "deploy-windows.ps1").read_text(encoding="utf-8")
    for contract in ("opencode-windows-x64", "Export-Clixml", "install-opencode-tools.ps1", 'PIP_CONFIG_FILE = "nul"', 'Get-Command "npm.cmd"', 'node-v*-win-x64', "language $OpenVikingLanguage"):
        assert contract in windows_deployment
    assert f"skills\\{SKILL_ID}" in windows_deployment
    assert f"skills\\{LEGACY_SKILL_ID}" in windows_deployment
    assert "skill-backups" in windows_deployment
    windows_ready = (universal / "runtime/openviking-ready.ps1").read_text(encoding="utf-8")
    assert "__OPENVIKING_READY_PROBE_9f3c__" in windows_ready
    assert "Import-Clixml" in windows_ready
    assert "readyCount" in windows_ready
    assert "WindowStyle Hidden" in windows_ready
    windows_verifier = (universal / "verify-windows-deployment.ps1").read_text(encoding="utf-8")
    assert "--tool ov_call" in windows_verifier
    assert "--tool ov_begin" in windows_verifier
    assert "ProviderDoctor" in windows_verifier
    windows_installer = (target / "scripts/install-opencode-tools.ps1").read_text(encoding="utf-8")
    assert "openviking-python-ast.py" in windows_installer
    assert "openviking-budget.ts" in windows_installer
    assert LEGACY_SKILL_ID in windows_installer and "skill-backups" in windows_installer
    linux_installer = (target / "scripts/install-opencode-tools.sh").read_text(encoding="utf-8")
    assert LEGACY_SKILL_ID in linux_installer and "skill-backups" in linux_installer
    windows_uninstaller = (universal / "uninstall-windows.ps1").read_text(encoding="utf-8")
    for contract in ("PurgeData", "-and -not $Yes", "PRESERVED_UNRELATED_PROCESS", "PRESERVED_MODIFIED_OR_SHARED"):
        assert contract in windows_uninstaller
    linux_uninstaller = (universal / "uninstall-linux.sh").read_text(encoding="utf-8")
    for contract in ("--purge-data", "--yes", "Refusing unsafe recursive removal", "PRESERVED_MODIFIED_OR_SHARED"):
        assert contract in linux_uninstaller
    assert "PRESERVED_RUNTIME=" in linux_uninstaller and "openviking-venv" in linux_uninstaller
    assert ".knowledge-graph" in windows_uninstaller and ".knowledge-graph" in linux_uninstaller
    assert (target / "scripts/uninstall-opencode-tools.ps1").is_file()
    assert (target / "scripts/uninstall-opencode-tools.sh").is_file()
    ov_tool = (target / "scripts/ov.ts").read_text(encoding="utf-8")
    assert 'process.platform === "win32"' in ov_tool
    assert "OPENVIKING_PYTHON" in ov_tool
    assert "confirm_repository_write" in ov_tool
    assert "GRAPH_CREATE_CONFIRMATION_REQUIRED" in ov_tool
    assert "GRAPH_UPDATE_CONFIRMATION_REQUIRED" in ov_tool
    assert "GRAPH_REPOSITORY_REQUIRED" not in ov_tool

    archive_files = 0
    if args.zip:
        with zipfile.ZipFile(args.zip.resolve()) as archive:
            assert archive.testzip() is None
            names = archive.namelist()
            assert "LICENSE" in names and len(names) == len({name.casefold() for name in names})
            assert len([name for name in names if name.endswith("/SKILL.md") or name == f"{SKILL_ID}/SKILL.md"]) == 1
            assert all(
                "\\" not in name
                and not name.startswith("/")
                and ".." not in PurePosixPath(name).parts
                for name in names
            )
            for name in names:
                relative = PurePosixPath(name)
                if relative.name.startswith("RELEASE-NOTES-"):
                    assert relative.name == "RELEASE-NOTES-V5.4.4.zh-CN.md", f"prior release notes in archive: {name}"
                assert relative.parts[0] in {SKILL_ID, "runtime"} or (
                    len(relative.parts) == 1 and relative.name in UNIVERSAL_ROOT_FILES
                ), name
                if relative.suffix.lower() in {".md", ".json", ".txt"}:
                    body = archive.read(name).decode("utf-8-sig")
                    assert not PRE_V458_RE.search(body), f"pre-v4.58 test version in archive: {name}"
            archive_files = len(names)

    print(json.dumps({
        "skill_files": len(source_files),
        "text_files_scanned": scanned,
        "credential_scan": "pass",
        "deployment_contract": "pass",
        "archive_files": archive_files,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
