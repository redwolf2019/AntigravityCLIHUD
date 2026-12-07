#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
. "$SCRIPT_DIR/lib-node.sh"

NODE_BIN=$(resolve_node || true)
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  printf 'agy-observability-hud | node missing\n'
  exit 0
fi

exec "$NODE_BIN" "$SCRIPT_DIR/agy-observability-hud.mjs" render "$@"
