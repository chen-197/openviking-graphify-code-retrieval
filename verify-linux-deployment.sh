#!/usr/bin/env bash
set -euo pipefail

export OPENCODE_DISABLE_MODELS_FETCH=true
cd "$HOME"
"$HOME/.local/bin/openviking-code-runtime" start

[[ "$(systemctl --user is-enabled openviking.service 2>/dev/null || true)" == "disabled" ]]
[[ "$(systemctl --user is-enabled opencode.service 2>/dev/null || true)" != "enabled" ]]
echo "linux_autostart=disabled"

"$HOME/.local/bin/ov" health -o json \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["result"]["healthy"]; print("openviking_health=pass")'
timeout 60 "$HOME/.local/bin/opencode-openviking" debug config >/dev/null
echo "opencode_config=pass"
timeout 60 "$HOME/.local/bin/opencode-openviking" debug skill \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); n=[x.get("name") for x in d]; assert "openviking-graphify-code-retrieval" in n; print("skill_load=pass")'

params='{"task":"architecture","profile":"compact","graph_mode":"off","routing_objective":"balanced","startup_mode":"fast","required_topics":["deployment"],"required_inventories":[],"root":"viking://resources/code-source"}'
timeout 60 "$HOME/.local/bin/opencode-openviking" debug agent build --tool ov_begin --params "$params" \
  | python3 -c '
import json, sys
outer = json.load(sys.stdin)
result = json.loads(outer["result"]["output"])
parts = {item["name"]: item for item in result["startup"]["parts"]}
assert result["started"] is True
assert parts["status"]["ok"] is True
assert parts["map"]["ok"] is True
print("opencode_ov_begin=pass")
'

echo "DEPLOYMENT_VERIFIED"
