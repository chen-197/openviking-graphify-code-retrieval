#!/usr/bin/env bash
set -euo pipefail

home_dir=${HOME}
config_dir=${OPENCODE_CONFIG_DIR:-}
remove_runtime=false
purge_data=false
confirmed=false
dry_run=false
force_shared_files=false
package_root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

usage() {
  cat <<'EOF'
Usage: uninstall-linux.sh [OPTIONS]

Default: remove only the OpenCode SKILL integration and preserve all runtime
configuration, credentials, indexes, Graphify graphs, repositories, and backups.

Options:
  --remove-runtime       Also stop services and remove the OpenViking venv,
                         user units, symlinks, and package-owned launchers.
  --purge-data           Also remove OpenViking configuration, credentials,
                         logs, and indexes. Requires --yes and implies runtime.
  --yes                  Confirm irreversible --purge-data deletion.
  --dry-run              Print planned changes without modifying files.
  --force-shared-files   Remove modified/unverifiable OpenCode tool copies.
  --config-dir DIR       Override the OpenCode configuration directory.
  --home DIR             Override HOME for isolated testing or custom installs.
EOF
}

while (($#)); do
  case "$1" in
    --remove-runtime) remove_runtime=true; shift ;;
    --purge-data) purge_data=true; remove_runtime=true; shift ;;
    --yes) confirmed=true; shift ;;
    --dry-run) dry_run=true; shift ;;
    --force-shared-files) force_shared_files=true; shift ;;
    --config-dir) [[ $# -ge 2 ]] || { echo "--config-dir requires a value" >&2; exit 2; }; config_dir=$2; shift 2 ;;
    --home) [[ $# -ge 2 ]] || { echo "--home requires a value" >&2; exit 2; }; home_dir=$2; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

home_dir=$(realpath -m -- "$home_dir")
[[ "$home_dir" != "/" ]] || { echo "Refusing to use / as HOME." >&2; exit 2; }
config_dir=${config_dir:-$home_dir/.config/opencode}
config_dir=$(realpath -m -- "$config_dir")
if $purge_data && ! $confirmed; then
  echo "--purge-data requires --yes because it deletes indexes and credentials." >&2
  exit 2
fi

run() {
  if $dry_run; then printf 'WOULD_RUN'; printf ' %q' "$@"; printf '\n'; else "$@"; fi
}

remove_file() {
  local path=$1
  if [[ ! -e "$path" && ! -L "$path" ]]; then printf 'NOT_FOUND %s\n' "$path"; return; fi
  if $dry_run; then printf 'WOULD_REMOVE %s\n' "$path"; else rm -f -- "$path"; printf 'REMOVED %s\n' "$path"; fi
}

remove_tree_exact() {
  local path actual
  path=$1
  actual=$(realpath -m -- "$path")
  shift
  local allowed=false
  for expected in "$@"; do [[ "$actual" == "$(realpath -m -- "$expected")" ]] && allowed=true; done
  $allowed || { echo "Refusing unsafe recursive removal: $actual" >&2; exit 2; }
  if [[ ! -e "$actual" ]]; then printf 'NOT_FOUND %s\n' "$actual"; return; fi
  if $dry_run; then printf 'WOULD_REMOVE_TREE %s\n' "$actual"; else rm -rf -- "$actual"; printf 'REMOVED_TREE %s\n' "$actual"; fi
}

installed_uninstaller="$config_dir/skills/openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.sh"
source_uninstaller="$package_root/openviking-graphify-code-retrieval/scripts/uninstall-opencode-tools.sh"
uninstaller=$source_uninstaller
[[ -f "$installed_uninstaller" ]] && uninstaller=$installed_uninstaller
[[ -f "$uninstaller" ]] || { echo "SKILL uninstaller not found." >&2; exit 2; }
uninstall_args=(--config-dir "$config_dir")
$dry_run && uninstall_args+=(--dry-run)
$force_shared_files && uninstall_args+=(--force-shared-files)
bash "$uninstaller" "${uninstall_args[@]}"

if $remove_runtime; then
  runtime="$home_dir/.local/bin/openviking-code-runtime"
  if [[ -x "$runtime" ]]; then run "$runtime" stop || true; else run systemctl --user stop opencode.service openviking.service || true; fi
  run systemctl --user disable opencode.service openviking.service || true
  remove_file "$home_dir/.config/systemd/user/opencode.service"
  remove_file "$home_dir/.config/systemd/user/openviking.service"
  remove_file "$home_dir/.config/systemd/user/openviking.service.d/proxy.conf"
  if ! $dry_run; then rmdir -- "$home_dir/.config/systemd/user/openviking.service.d" 2>/dev/null || true; fi
  run systemctl --user daemon-reload || true

  for name in openviking-ready opencode-openviking openviking-code-runtime openviking-code-keepalive; do
    installed="$home_dir/.local/bin/$name"
    source="$package_root/runtime/$name"
    if [[ ! -e "$installed" ]]; then printf 'NOT_FOUND %s\n' "$installed"
    elif $force_shared_files || [[ -f "$source" ]] && cmp -s -- "$source" "$installed"; then remove_file "$installed"
    else printf 'PRESERVED_MODIFIED_OR_SHARED %s\n' "$installed"
    fi
  done
  for name in ov openviking-server; do
    link="$home_dir/.local/bin/$name"
    if [[ -L "$link" && "$(realpath -m -- "$link")" == "$home_dir/.local/share/openviking-venv/"* ]]; then remove_file "$link"
    elif [[ -e "$link" || -L "$link" ]]; then printf 'PRESERVED_MODIFIED_OR_SHARED %s\n' "$link"
    fi
  done
  remove_tree_exact "$home_dir/.local/share/openviking-venv" "$home_dir/.local/share/openviking-venv"
else
  echo "PRESERVED_RUNTIME=$home_dir/.local/share/openviking-venv"
fi

if $purge_data; then
  remove_tree_exact "$home_dir/.openviking" "$home_dir/.openviking"
  remove_tree_exact "$home_dir/.local/share/openviking" "$home_dir/.local/share/openviking"
fi

echo "UNINSTALL_WSL_OK"
echo "PRESERVED=Repositories, external .knowledge-graph directories, skill-backups, shared OpenCode configuration and executable"
