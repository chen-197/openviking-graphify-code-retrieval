#!/usr/bin/env bash
set -euo pipefail

OPENVIKING_VERSION="${OPENVIKING_VERSION:-0.4.15}"
OPENCODE_VERSION="${OPENCODE_VERSION:-1.18.1}"
PYPI_INDEX="${PYPI_INDEX:-https://mirrors.aliyun.com/pypi/simple/}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
OPENVIKING_PROXY_URL="${OPENVIKING_PROXY_URL:-}"
OPENVIKING_ARK_API_BASE="${OPENVIKING_ARK_API_BASE:-https://ark.cn-beijing.volces.com/api/coding/v3}"
OPENVIKING_EMBEDDING_MODEL="${OPENVIKING_EMBEDDING_MODEL:-doubao-embedding-vision}"
OPENVIKING_VLM_MODEL="${OPENVIKING_VLM_MODEL:-}"
OPENVIKING_VLM_API_BASE="${OPENVIKING_VLM_API_BASE:-$OPENVIKING_ARK_API_BASE}"
OPENCODE_SERVER_PORT="${OPENCODE_SERVER_PORT:-4096}"
TREE_SITTER_PACK_VERSION="${TREE_SITTER_PACK_VERSION:-1.14.3}"
TREE_SITTER_BUNDLE_URL="${TREE_SITTER_BUNDLE_URL:-https://github.com/xberg-io/tree-sitter-language-pack/releases/download/v1.14.3/parsers-linux-x86_64.tar.zst}"
TREE_SITTER_BUNDLE_SHA256="${TREE_SITTER_BUNDLE_SHA256:-935c0990f08cde9f41ff5519de5129b6b73acebcc80a6db647a1aadf5ca19a77}"
SKILL_SOURCE="${SKILL_SOURCE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/openviking-graphify-code-retrieval}"
RUNTIME_SOURCE="${RUNTIME_SOURCE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/runtime}"

# Keep OpenCode discovery inside the Linux home. Starting from /mnt/c can make
# it scan the Windows workspace and turn a smoke test into a long project load.
cd "$HOME"

for command in python3 curl jq npm rg sha256sum sha512sum tar systemctl zstd; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Missing dependency: $command" >&2
    echo "Ubuntu example: sudo apt-get install python3-venv curl jq nodejs npm ripgrep ca-certificates zstd" >&2
    exit 2
  fi
done
if [[ "$HOME" == *[[:space:]]* ]]; then
  echo "HOME directory containing whitespace is not supported for systemd user units: $HOME" >&2
  exit 2
fi
if ! systemctl --user show-environment >/dev/null 2>&1; then
  echo "systemd user session is unavailable. In WSL2 enable systemd=true in /etc/wsl.conf (then restart WSL), or use scripts/install-opencode-tools.sh for SKILL-only install." >&2
  exit 2
fi

venv="$HOME/.local/share/openviking-venv"
config_dir="$HOME/.openviking"
opencode_dir="$HOME/.config/opencode"
skill_target="$opencode_dir/skills/openviking-graphify-code-retrieval"
legacy_skill_target="$opencode_dir/skills/openviking-code-map"
skill_backup_dir="$opencode_dir/skill-backups"
opencode_server_env="$opencode_dir/opencode-server.env"
opencode_agent_env="$opencode_dir/opencode-agent.env"

install -d -m 700 "$HOME/.local/bin" "$HOME/.local/share" "$config_dir" "$opencode_dir"
python3 -m venv "$venv"
"$venv/bin/pip" install --upgrade \
  "openviking==$OPENVIKING_VERSION" \
  "tree-sitter-language-pack==$TREE_SITTER_PACK_VERSION" \
  --index-url "$PYPI_INDEX" --timeout 30
ln -sfn "$venv/bin/ov" "$HOME/.local/bin/ov"
ln -sfn "$venv/bin/openviking-server" "$HOME/.local/bin/openviking-server"

installed_tree_sitter_version="$("$venv/bin/python" -c 'import importlib.metadata; print(importlib.metadata.version("tree-sitter-language-pack"))')"
if [[ "$installed_tree_sitter_version" != "$TREE_SITTER_PACK_VERSION" ]]; then
  echo "Unsupported tree-sitter-language-pack version: $installed_tree_sitter_version" >&2
  echo "Set matching TREE_SITTER_PACK_VERSION, TREE_SITTER_BUNDLE_URL, and TREE_SITTER_BUNDLE_SHA256 values." >&2
  exit 2
fi
parser_count="$("$venv/bin/python" -c 'import tree_sitter_language_pack as t; print(len(t.downloaded_languages()))')"
if [[ "$parser_count" -eq 0 ]]; then
  (
    parser_archive="$(mktemp --suffix=.tar.zst)"
    trap 'rm -f "$parser_archive"' EXIT
    curl -fsSL --connect-timeout 10 --max-time 600 "$TREE_SITTER_BUNDLE_URL" -o "$parser_archive"
    printf '%s  %s\n' "$TREE_SITTER_BUNDLE_SHA256" "$parser_archive" | sha256sum -c -
    parser_cache="$("$venv/bin/python" -c 'import tree_sitter_language_pack as t; print(t.cache_dir())')"
    install -d -m 700 "$parser_cache"
    tar --zstd -xf "$parser_archive" -C "$parser_cache"
  )
fi
"$venv/bin/python" -c 'import tree_sitter_language_pack as t; assert "python" in t.downloaded_languages(); assert "bash" in t.downloaded_languages()'

case "$(uname -m)" in
  x86_64)
    opencode_package="opencode-linux-x64"
    default_opencode_sha512="e8ea813614079497a3341753e4e06b5f22f0016470737ce610c60a29abd6bb733b46972e3b4e3861dad6ebc66c89e53fafd85665cf096f5b0d1ee6f89067430f"
    if [[ "$OPENCODE_VERSION" != "1.18.1" && -z "${OPENCODE_SHA512:-}" ]]; then
      echo "OPENCODE_SHA512 must be set when overriding OPENCODE_VERSION=$OPENCODE_VERSION." >&2
      exit 2
    fi
    opencode_sha512="${OPENCODE_SHA512:-$default_opencode_sha512}"
    ;;
  *)
    echo "This pinned installer currently supports Linux x86_64 only." >&2
    exit 2
    ;;
esac

archive="$(mktemp --suffix=.tgz)"
extract_dir="$(mktemp -d)"
trap 'rm -rf "$archive" "$extract_dir"' EXIT
curl -fsSL --connect-timeout 10 --max-time 180 \
  "$NPM_REGISTRY/$opencode_package/-/$opencode_package-$OPENCODE_VERSION.tgz" \
  -o "$archive"
printf '%s  %s\n' "$opencode_sha512" "$archive" | sha512sum -c -
tar -xzf "$archive" -C "$extract_dir"
install -m 755 "$extract_dir/package/bin/opencode" "$HOME/.local/bin/opencode"

install -d -m 700 "$opencode_dir"
if [[ ! -e "$opencode_dir/package.json" ]]; then
  cat > "$opencode_dir/package.json" <<'EOF'
{
  "private": true,
  "type": "module"
}
EOF
fi
npm install --prefix "$opencode_dir" --registry "$NPM_REGISTRY" \
  --fetch-timeout 30000 --fetch-retries 3 --no-audit --no-fund \
  --save --save-exact --package-lock=true "@opencode-ai/plugin@$OPENCODE_VERSION"
python3 - "$opencode_dir" <<'PY'
import json
import pathlib
import sys

opencode_dir = pathlib.Path(sys.argv[1])
plugin_dir = opencode_dir / "node_modules" / "@opencode-ai" / "plugin"
pkg_path = opencode_dir / "package.json"
lock_path = opencode_dir / "package-lock.json"
if not plugin_dir.is_dir():
    raise SystemExit(f"Missing installed OpenCode plugin directory: {plugin_dir}")
if not pkg_path.is_file():
    raise SystemExit(f"Missing OpenCode package.json: {pkg_path}")
if not lock_path.is_file():
    raise SystemExit(f"Missing OpenCode package-lock.json: {lock_path}")
pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
lock = json.loads(lock_path.read_text(encoding="utf-8"))
fields = ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies")
expected = {"@opencode-ai/plugin"}
for field in fields:
    expected.update((pkg.get(field) or {}).keys())
root_pkg = (lock.get("packages") or {}).get("") or {}
locked = set()
for field in fields:
    locked.update((root_pkg.get(field) or {}).keys())
missing = sorted(expected - locked)
if missing:
    raise SystemExit(f"OpenCode package-lock.json missing entries: {missing}")
PY

if [[ ! -s "$opencode_server_env" ]]; then
  opencode_server_password="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
  printf 'OPENCODE_SERVER_USERNAME=opencode\nOPENCODE_SERVER_PASSWORD=%s\n' \
    "$opencode_server_password" > "$opencode_server_env"
fi
chmod 600 "$opencode_server_env"

install -d -m 700 "$skill_backup_dir"
skill_backup_stamp=$(date +%Y%m%d%H%M%S)
for existing_skill in "$skill_target" "$legacy_skill_target"; do
  if [[ -e "$existing_skill" ]]; then
    base_backup="$skill_backup_dir/$(basename "$existing_skill")-$skill_backup_stamp"
    backup="$base_backup"
    suffix=1
    while [[ -e "$backup" ]]; do
      backup="$base_backup-$suffix"
      suffix=$((suffix + 1))
    done
    mv "$existing_skill" "$backup"
  fi
done
install -d -m 700 "$(dirname "$skill_target")"
cp -a "$SKILL_SOURCE" "$skill_target"
chmod -R u+rwX,go-rwx "$skill_target"
"$skill_target/scripts/install-opencode-tools.sh" "$skill_target"

openviking_provider_status=unconfigured
if [[ -s "$config_dir/ov.conf" ]]; then
  openviking_provider_status=preserved-existing
elif [[ -n "${OPENVIKING_ARK_API_KEY:-}" ]]; then
  OPENVIKING_ARK_API_BASE="$OPENVIKING_ARK_API_BASE" \
  OPENVIKING_EMBEDDING_MODEL="$OPENVIKING_EMBEDDING_MODEL" \
  OPENVIKING_VLM_MODEL="$OPENVIKING_VLM_MODEL" \
  OPENVIKING_VLM_API_BASE="$OPENVIKING_VLM_API_BASE" \
  OPENVIKING_API_KEY_PLACEHOLDER='$OPENVIKING_ARK_API_KEY' \
  python3 - "$config_dir/ov.conf" <<'PY'
import json
import os
import sys

config = {
    "storage": {"workspace": os.path.expanduser("~/.local/share/openviking/data")},
    "embedding": {
        "max_concurrent": 1,
        "max_retries": 3,
        "text_source": "content_only",
        "max_input_tokens": 4096,
        "dense": {
            "provider": "volcengine",
            "api_base": os.environ["OPENVIKING_ARK_API_BASE"],
            "api_key": os.environ["OPENVIKING_API_KEY_PLACEHOLDER"],
            "model": os.environ["OPENVIKING_EMBEDDING_MODEL"],
            "dimension": 1024,
            "input": "multimodal",
            "batch_size": 16,
        },
    },
}
if os.environ["OPENVIKING_VLM_MODEL"]:
    config["vlm"] = {
        "provider": "volcengine",
        "api_base": os.environ["OPENVIKING_VLM_API_BASE"],
        "api_key": os.environ["OPENVIKING_API_KEY_PLACEHOLDER"],
        "model": os.environ["OPENVIKING_VLM_MODEL"],
        "temperature": 0.0,
        "thinking": False,
        "max_concurrent": 1,
        "max_retries": 3,
        "max_tokens": 2048,
    }
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    json.dump(config, handle, indent=2)
    handle.write("\n")
PY
  chmod 600 "$config_dir/ov.conf"
  openviking_provider_status=volcengine-preset
fi
if [[ -n "${OPENVIKING_ARK_API_KEY:-}" ]]; then
  printf 'OPENVIKING_ARK_API_KEY=%s\n' "$OPENVIKING_ARK_API_KEY" > "$config_dir/ark.env"
  chmod 600 "$config_dir/ark.env"
fi
if [[ "$OPENVIKING_PROXY_URL" == *$'\n'* || "$OPENVIKING_PROXY_URL" == *$'\r'* ]]; then
  echo "OPENVIKING_PROXY_URL must be a single-line URL." >&2
  exit 2
fi
: > "$config_dir/proxy.env"
if [[ -n "$OPENVIKING_PROXY_URL" ]]; then
  printf 'HTTP_PROXY=%s\nHTTPS_PROXY=%s\nALL_PROXY=%s\n' \
    "$OPENVIKING_PROXY_URL" "$OPENVIKING_PROXY_URL" "$OPENVIKING_PROXY_URL" \
    >> "$config_dir/proxy.env"
  printf 'http_proxy=%s\nhttps_proxy=%s\nall_proxy=%s\n' \
    "$OPENVIKING_PROXY_URL" "$OPENVIKING_PROXY_URL" "$OPENVIKING_PROXY_URL" \
    >> "$config_dir/proxy.env"
  printf 'NO_PROXY=127.0.0.1,localhost\nno_proxy=127.0.0.1,localhost\n' >> "$config_dir/proxy.env"
fi
chmod 600 "$config_dir/proxy.env"
cat > "$config_dir/ovcli.conf" <<'JSON'
{
  "url": "http://127.0.0.1:1933",
  "timeout": 180,
  "output": "json",
  "show_progress": false
}
JSON
chmod 600 "$config_dir/ovcli.conf"

install -d -m 700 "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/openviking.service" <<EOF
[Unit]
Description=OpenViking local code context service
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
EnvironmentFile=-$config_dir/ark.env
EnvironmentFile=-$config_dir/proxy.env
ExecStart=$HOME/.local/bin/openviking-server --config $config_dir/ov.conf --host 127.0.0.1 --port 1933
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
EOF
chmod 600 "$HOME/.config/systemd/user/openviking.service"

cat > "$HOME/.config/systemd/user/opencode.service" <<EOF
[Unit]
Description=OpenCode reusable local Agent server
Requires=openviking.service
After=openviking.service

[Service]
Type=simple
EnvironmentFile=$opencode_server_env
EnvironmentFile=-$opencode_agent_env
Environment=OPENCODE_DISABLE_MODELS_FETCH=true
ExecStart=$HOME/.local/bin/opencode serve --hostname 127.0.0.1 --port $OPENCODE_SERVER_PORT
Restart=on-failure
RestartSec=3
TimeoutStopSec=30
NoNewPrivileges=true
PrivateTmp=true
WorkingDirectory=$HOME
EOF
chmod 600 "$HOME/.config/systemd/user/opencode.service"
systemctl --user daemon-reload
systemctl --user disable openviking.service >/dev/null 2>&1 || true
systemctl --user disable opencode.service >/dev/null 2>&1 || true

install -m 700 "$RUNTIME_SOURCE/openviking-ready" "$HOME/.local/bin/openviking-ready"
install -m 700 "$RUNTIME_SOURCE/opencode-openviking" "$HOME/.local/bin/opencode-openviking"
install -m 700 "$RUNTIME_SOURCE/openviking-code-runtime" "$HOME/.local/bin/openviking-code-runtime"
install -m 700 "$RUNTIME_SOURCE/openviking-code-keepalive" "$HOME/.local/bin/openviking-code-keepalive"

if [[ -s "$config_dir/ov.conf" ]]; then
  "$HOME/.local/bin/openviking-code-runtime" start
  env -u OPENVIKING_ARK_API_KEY OPENCODE_DISABLE_MODELS_FETCH=true \
    timeout 60 "$HOME/.local/bin/opencode-openviking" debug skill \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); n=[x.get("name") for x in d]; assert "openviking-graphify-code-retrieval" in n'
else
  OPENVIKING_CLI="$HOME/.local/bin/ov" OPENCODE_DISABLE_MODELS_FETCH=true \
    timeout 60 "$HOME/.local/bin/opencode" debug skill \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); n=[x.get("name") for x in d]; assert "openviking-graphify-code-retrieval" in n'
fi

echo "DEPLOYMENT_OK"
echo "OPENCODE_AGENT_CONFIG=PRESERVED"
echo "OPENVIKING_PROVIDER_CONFIG=$openviking_provider_status"
if [[ "$openviking_provider_status" == unconfigured ]]; then
  echo "OPENVIKING_NEXT_STEP=Run $HOME/.local/bin/openviking-server init to choose an embedding provider, including local or self-hosted options."
fi
if [[ "$openviking_provider_status" == volcengine-preset && -n "$OPENVIKING_VLM_MODEL" ]]; then
  echo "OPENVIKING_VLM=$OPENVIKING_VLM_MODEL"
elif [[ "$openviking_provider_status" == preserved-existing ]]; then
  echo "OPENVIKING_VLM=preserved"
else
  echo "OPENVIKING_VLM=disabled"
fi
echo "OpenViking provider choice is independent of the OpenCode Agent provider and model."
echo "For an OpenCode systemd server, put Agent-specific environment variables in $opencode_agent_env."
if [[ -s "$config_dir/ov.conf" ]]; then
  echo "The user services are running for the current session but are not enabled at boot."
else
  echo "The user services are installed (not enabled at boot) and will start once ov.conf is configured."
fi
echo "Manage them with ~/.local/bin/openviking-code-runtime {start|status|stop|run|attach|logs}."
if grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then
  echo "WSL only: to keep the distribution alive after closing terminals, run runtime/openviking-code-runtime.ps1 start from Windows."
fi
