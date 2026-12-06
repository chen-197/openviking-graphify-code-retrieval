#!/usr/bin/env bash
set -euo pipefail

if [[ -n "${OPENVIKING_CLI:-}" ]]; then
  ov_cli=$OPENVIKING_CLI
elif [[ -n "${OV:-}" ]]; then
  ov_cli=$OV
elif [[ -n "${VIRTUAL_ENV:-}" && -x "$VIRTUAL_ENV/bin/ov" ]]; then
  ov_cli=$VIRTUAL_ENV/bin/ov
elif [[ -x "${HOME}/.local/bin/ov" ]]; then
  ov_cli=${HOME}/.local/bin/ov
else
  ov_cli=ov
fi
command=${1:-}

case "$command" in
  health)
    exec "$ov_cli" health
    ;;
  ls)
    root=${2:?root URI required}
    exec "$ov_cli" ls "$root" -o json
    ;;
  grep)
    root=${2:?root URI required}
    pattern=${3:?pattern required}
    limit=${4:-20}
    exec "$ov_cli" grep "$pattern" -u "$root" -n "$limit" -o json
    ;;
  find)
    root=${2:?root URI required}
    query=${3:?query required}
    limit=${4:-10}
    exec "$ov_cli" find "$query" --context-type resource -u "$root" -n "$limit" -o json
    ;;
  read-window)
    uri=${2:?resource URI required}
    start=${3:?start line required}
    end=${4:?end line required}
    "$ov_cli" read "$uri" -o json | jq -r '.result' | sed -n "${start},${end}p"
    ;;
  *)
    printf 'usage: %s {health|ls|grep|find|read-window} ...\n' "$0" >&2
    exit 2
    ;;
esac
