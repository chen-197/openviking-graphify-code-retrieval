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

OPENVIKING_TOOL_PROFILE="${OPENVIKING_TOOL_PROFILE:-auto}"
resolved_profile="$OPENVIKING_TOOL_PROFILE"
if [[ "$resolved_profile" == "auto" ]]; then
  ov_tool_file="$HOME/.config/opencode/tools/ov.ts"
  if [[ -f "$ov_tool_file" ]] && grep -Eq "lazy-tool-runtime|opencode-lazy-tools" "$ov_tool_file"; then
    resolved_profile="lazy"
  else
    resolved_profile="retrieval"
  fi
fi
echo "tool_profile=$resolved_profile"

begin_input='{"task":"architecture","profile":"compact","graph_mode":"off","routing_objective":"balanced","startup_mode":"fast","artifact_mode":false,"required_topics":["deployment"],"required_inventories":[],"root":"viking://resources/code-source"}'
if [[ "$resolved_profile" == "lazy" ]]; then
  lazy_params="{\"operation\":\"ov_begin\",\"input\":$begin_input}"
  tool_output=$(timeout 60 "$HOME/.local/bin/opencode-openviking" debug agent build --tool ov_call --params "$lazy_params")
  pass_label="opencode_ov_call=pass"
else
  tool_output=$(timeout 60 "$HOME/.local/bin/opencode-openviking" debug agent build --tool ov_begin --params "$begin_input")
  pass_label="opencode_ov_begin=pass"
fi
python3 -c '
import json, sys
outer = json.load(sys.stdin)
result = json.loads(outer["result"]["output"])
parts = {item["name"]: item for item in result["startup"]["parts"]}
assert result["started"] is True
assert parts["status"]["ok"] is True
assert parts["map"]["ok"] is True
print(sys.argv[1])
' "$pass_label" <<<"$tool_output"

echo "DEPLOYMENT_VERIFIED"
