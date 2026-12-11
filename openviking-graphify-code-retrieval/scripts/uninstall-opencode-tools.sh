#!/usr/bin/env bash
set -euo pipefail

xdg_config_home=${XDG_CONFIG_HOME:-${HOME}/.config}
config_dir=${OPENCODE_CONFIG_DIR:-$xdg_config_home/opencode}
dry_run=false
force_shared_files=false

usage() {
  cat <<'EOF'
Usage: uninstall-opencode-tools.sh [--config-dir DIR] [--dry-run] [--force-shared-files]

Remove the OpenViking-Graphify SKILL integration. OpenViking indexes, Graphify
graphs, repositories, credentials, and skill-backups are never removed.

Options:
  --config-dir DIR       OpenCode configuration directory.
  --dry-run              Print planned changes without modifying files.
  --force-shared-files   Remove shared tool/plugin files even if ownership
                         cannot be confirmed from the installed SKILL copy.
EOF
}

while (($#)); do
  case "$1" in
    --config-dir)
      [[ $# -ge 2 ]] || { echo "--config-dir requires a value" >&2; exit 2; }
      config_dir=$2
      shift 2
      ;;
    --dry-run) dry_run=true; shift ;;
    --force-shared-files) force_shared_files=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

config_dir=$(realpath -m -- "$config_dir")
[[ "$config_dir" != "/" ]] || { echo "Refusing to use / as the OpenCode configuration directory." >&2; exit 2; }
skill_dir="$config_dir/skills/openviking-graphify-code-retrieval"
expected_skill_dir=$(realpath -m -- "$config_dir/skills/openviking-graphify-code-retrieval")
[[ "$skill_dir" == "$expected_skill_dir" ]] || { echo "Unsafe SKILL path: $skill_dir" >&2; exit 2; }
fallback_skill_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

remove_path() {
  local path=$1
  if [[ ! -e "$path" && ! -L "$path" ]]; then
    printf 'NOT_FOUND %s\n' "$path"
    return
  fi
  if $dry_run; then
    printf 'WOULD_REMOVE %s\n' "$path"
  else
    rm -f -- "$path"
    printf 'REMOVED %s\n' "$path"
  fi
}

remove_shared_if_owned() {
  local installed=$1
  shift
  if [[ ! -e "$installed" && ! -L "$installed" ]]; then
    printf 'NOT_FOUND %s\n' "$installed"
    return
  fi
  local owned=false
  local source
  for source in "$@"; do
    if [[ -f "$source" && -f "$installed" ]] && cmp -s -- "$source" "$installed"; then
      owned=true
      break
    fi
  done
  if $force_shared_files || $owned; then
    remove_path "$installed"
  else
    printf 'PRESERVED_MODIFIED_OR_SHARED %s\n' "$installed"
  fi
}

remove_shared_if_owned "$config_dir/tools/ov.ts" \
  "$skill_dir/scripts/ov.ts" "$skill_dir/scripts/opencode-retrieval-tools.ts" "$skill_dir/scripts/opencode-audit-tools.ts" "$skill_dir/scripts/opencode-lazy-tools.ts" \
  "$fallback_skill_dir/scripts/ov.ts" "$fallback_skill_dir/scripts/opencode-retrieval-tools.ts" "$fallback_skill_dir/scripts/opencode-audit-tools.ts" "$fallback_skill_dir/scripts/opencode-lazy-tools.ts"
remove_shared_if_owned "$config_dir/tools/ov-read-transport.ts" "$skill_dir/scripts/ov-read-transport.ts" "$fallback_skill_dir/scripts/ov-read-transport.ts"
remove_shared_if_owned "$config_dir/tools/concept-pages.ts" "$skill_dir/scripts/concept-pages.ts" "$fallback_skill_dir/scripts/concept-pages.ts"
remove_shared_if_owned "$config_dir/tools/query-shape.ts" "$skill_dir/scripts/query-shape.ts" "$fallback_skill_dir/scripts/query-shape.ts"
remove_shared_if_owned "$config_dir/tools/openviking-python-ast.py" "$skill_dir/scripts/python_ast_map.py" "$fallback_skill_dir/scripts/python_ast_map.py"
remove_shared_if_owned "$config_dir/tools/openviking-structural-map.py" "$skill_dir/scripts/structural_map.py" "$fallback_skill_dir/scripts/structural_map.py"
remove_shared_if_owned "$config_dir/tools/graphify-incremental.py" "$skill_dir/scripts/graphify_incremental.py" "$fallback_skill_dir/scripts/graphify_incremental.py"
remove_shared_if_owned "$config_dir/plugins/openviking-budget.ts" "$skill_dir/scripts/openviking-budget.ts" "$fallback_skill_dir/scripts/openviking-budget.ts"

if [[ -e "$skill_dir" ]]; then
  if $dry_run; then
    printf 'WOULD_REMOVE_TREE %s\n' "$skill_dir"
  else
    rm -rf -- "$skill_dir"
    printf 'REMOVED_TREE %s\n' "$skill_dir"
  fi
else
  printf 'NOT_FOUND %s\n' "$skill_dir"
fi

if ! $dry_run; then
  rmdir -- "$config_dir/tools" "$config_dir/plugins" "$config_dir/skills" 2>/dev/null || true
fi

echo "UNINSTALL_SKILL_OK"
echo "PRESERVED=OpenViking indexes, Graphify graphs, repositories, credentials, skill-backups"
