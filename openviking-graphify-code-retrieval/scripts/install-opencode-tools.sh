#!/usr/bin/env bash
set -euo pipefail

xdg_config_home=${XDG_CONFIG_HOME:-${HOME}/.config}
config_dir=${OPENCODE_CONFIG_DIR:-$xdg_config_home/opencode}
source_skill_dir=${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
target_skill_dir=$config_dir/skills/openviking-graphify-code-retrieval
legacy_skill_dir=$config_dir/skills/openviking-code-map
tool_profile=${OPENVIKING_TOOL_PROFILE:-retrieval}
case "$tool_profile" in
  retrieval|lazy) ;;
  *) echo "Unsupported OpenViking tool profile" >&2; exit 2 ;;
esac
if [[ "$tool_profile" == lazy && ( "${OPENVIKING_AUDIT_TOOLS:-}" == 1 || "${OPENVIKING_AGENT_GUARDS:-}" == 1 ) ]]; then
  echo "Lazy retrieval cannot be combined with audit tools or legacy Agent guards" >&2
  exit 2
fi

if [[ ! -f "$source_skill_dir/SKILL.md" || ! -f "$source_skill_dir/scripts/ov.ts" ]]; then
  echo "Invalid OpenViking skill source: $source_skill_dir" >&2
  exit 2
fi

source_real=$(cd "$source_skill_dir" && pwd)
install -d -m 700 "$config_dir/skills"
target_real="$(cd "$config_dir/skills" && pwd)/openviking-graphify-code-retrieval"
if [[ "$source_real" != "$target_real" ]]; then
  backup_root=$config_dir/skill-backups
  timestamp=$(date +%Y%m%d%H%M%S)
  install -d -m 700 "$backup_root"
  for existing in "$target_skill_dir" "$legacy_skill_dir"; do
    if [[ -e "$existing" ]]; then
      base_backup="$backup_root/$(basename "$existing")-$timestamp"
      backup="$base_backup"
      suffix=1
      while [[ -e "$backup" ]]; do
        backup="$base_backup-$suffix"
        suffix=$((suffix + 1))
      done
      mv "$existing" "$backup"
    fi
  done
  install -d -m 700 "$target_skill_dir/scripts" "$target_skill_dir/references"
  install -m 600 "$source_skill_dir/SKILL.md" "$target_skill_dir/SKILL.md"
  install -m 600 "$source_skill_dir/scripts/ov.ts" "$target_skill_dir/scripts/ov.ts"
  install -m 600 "$source_skill_dir/scripts/opencode-retrieval-tools.ts" "$target_skill_dir/scripts/opencode-retrieval-tools.ts"
  install -m 600 "$source_skill_dir/scripts/opencode-audit-tools.ts" "$target_skill_dir/scripts/opencode-audit-tools.ts"
  install -m 600 "$source_skill_dir/scripts/opencode-lazy-tools.ts" "$target_skill_dir/scripts/opencode-lazy-tools.ts"
  install -m 600 "$source_skill_dir/scripts/lazy-tool-runtime.ts" "$target_skill_dir/scripts/lazy-tool-runtime.ts"
  install -m 600 "$source_skill_dir/scripts/ov-read-transport.ts" "$target_skill_dir/scripts/ov-read-transport.ts"
  install -m 600 "$source_skill_dir/scripts/concept-pages.ts" "$target_skill_dir/scripts/concept-pages.ts"
  install -m 600 "$source_skill_dir/scripts/query-shape.ts" "$target_skill_dir/scripts/query-shape.ts"
  install -m 700 "$source_skill_dir/scripts/python_ast_map.py" "$target_skill_dir/scripts/python_ast_map.py"
  install -m 700 "$source_skill_dir/scripts/structural_map.py" "$target_skill_dir/scripts/structural_map.py"
  install -m 700 "$source_skill_dir/scripts/graphify_incremental.py" "$target_skill_dir/scripts/graphify_incremental.py"
  install -m 700 "$source_skill_dir/scripts/ov-code-context.sh" "$target_skill_dir/scripts/ov-code-context.sh"
  install -m 600 "$source_skill_dir/scripts/ov-code-context.ps1" "$target_skill_dir/scripts/ov-code-context.ps1"
  install -m 700 "$source_skill_dir/scripts/install-opencode-tools.sh" "$target_skill_dir/scripts/install-opencode-tools.sh"
  install -m 600 "$source_skill_dir/scripts/install-opencode-tools.ps1" "$target_skill_dir/scripts/install-opencode-tools.ps1"
  install -m 700 "$source_skill_dir/scripts/uninstall-opencode-tools.sh" "$target_skill_dir/scripts/uninstall-opencode-tools.sh"
  install -m 600 "$source_skill_dir/scripts/uninstall-opencode-tools.ps1" "$target_skill_dir/scripts/uninstall-opencode-tools.ps1"
  install -m 600 "$source_skill_dir/scripts/openviking-budget.ts" "$target_skill_dir/scripts/openviking-budget.ts"
  install -m 600 "$source_skill_dir/scripts/agent-guards.ts" "$target_skill_dir/scripts/agent-guards.ts"
  install -m 600 "$source_skill_dir/references/budget-calibration.md" "$target_skill_dir/references/budget-calibration.md"
  install -m 600 "$source_skill_dir/references/validation-strategy.md" "$target_skill_dir/references/validation-strategy.md"
  install -m 600 "$source_skill_dir/references/platform-support.md" "$target_skill_dir/references/platform-support.md"
  install -m 600 "$source_skill_dir/references/language-support.md" "$target_skill_dir/references/language-support.md"
  install -m 600 "$source_skill_dir/references/routing-boundary.md" "$target_skill_dir/references/routing-boundary.md"
  install -m 600 "$source_skill_dir/references/native-search.md" "$target_skill_dir/references/native-search.md"
  install -m 600 "$source_skill_dir/references/result-states.md" "$target_skill_dir/references/result-states.md"
  install -m 600 "$source_skill_dir/references/evidence-paging.md" "$target_skill_dir/references/evidence-paging.md"
  install -m 600 "$source_skill_dir/references/retrieval-details.md" "$target_skill_dir/references/retrieval-details.md"
fi

install -d -m 700 "$config_dir/tools"
install -d -m 700 "$config_dir/plugins"
tool_entry=opencode-retrieval-tools.ts
if [[ "$tool_profile" == lazy ]]; then
  tool_entry=opencode-lazy-tools.ts
elif [[ "${OPENVIKING_AUDIT_TOOLS:-}" == "1" ]]; then
  tool_profile=retrieval+audit
  tool_entry=opencode-audit-tools.ts
fi
install -m 600 "$target_skill_dir/scripts/$tool_entry" "$config_dir/tools/ov.ts"
install -m 600 "$target_skill_dir/scripts/ov-read-transport.ts" "$config_dir/tools/ov-read-transport.ts"
install -m 600 "$target_skill_dir/scripts/concept-pages.ts" "$config_dir/tools/concept-pages.ts"
install -m 600 "$target_skill_dir/scripts/query-shape.ts" "$config_dir/tools/query-shape.ts"
install -m 700 "$target_skill_dir/scripts/python_ast_map.py" "$config_dir/tools/openviking-python-ast.py"
install -m 700 "$target_skill_dir/scripts/structural_map.py" "$config_dir/tools/openviking-structural-map.py"
install -m 700 "$target_skill_dir/scripts/graphify_incremental.py" "$config_dir/tools/graphify-incremental.py"
install -m 600 "$target_skill_dir/scripts/openviking-budget.ts" "$config_dir/plugins/openviking-budget.ts"
echo "INSTALLED_OPENVIKING_SKILL=$target_skill_dir"
echo "INSTALLED_OPENVIKING_TOOLS=$config_dir/tools/ov.ts"
echo "INSTALLED_OPENVIKING_QUERY_GUARD=$config_dir/tools/query-shape.ts"
echo "INSTALLED_OPENVIKING_PYTHON_AST=$config_dir/tools/openviking-python-ast.py"
echo "INSTALLED_OPENVIKING_STRUCTURAL_MAP=$config_dir/tools/openviking-structural-map.py"
echo "INSTALLED_OPENVIKING_PLUGIN=$config_dir/plugins/openviking-budget.ts"
echo "OPENVIKING_TOOL_PROFILE=$tool_profile"
echo "OPENVIKING_AGENT_GUARDS=Optional; disabled unless OPENVIKING_AGENT_GUARDS=1 at OpenCode startup"
if [[ -n "${OPENVIKING_GRAPH_PATH:-}" ]]; then
  echo "CONFIGURED_OPENVIKING_GRAPH=$OPENVIKING_GRAPH_PATH"
else
  echo "OPTIONAL_OPENVIKING_GRAPH=Auto-discovers graphify-out/graph.json; set OPENVIKING_GRAPH_PATH only to override"
fi
