#!/bin/sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

is_usable_node() {
  [ -n "${1:-}" ] && [ -x "$1" ] && "$1" -e "process.exit(0)" >/dev/null 2>&1
}

resolve_node() {
  if is_usable_node "${AGY_HUD_NODE:-}"; then
    printf '%s\n' "$AGY_HUD_NODE"
    return 0
  fi
  PATH_NODE=$(command -v node 2>/dev/null || true)
  if is_usable_node "$PATH_NODE"; then
    printf '%s\n' "$PATH_NODE"
    return 0
  fi
  for candidate in "$HOME"/.nvm/versions/node/*/bin/node /opt/homebrew/bin/node /usr/local/bin/node; do
    if is_usable_node "$candidate"; then
      printf '%s\n' "$candidate"
    fi
  done | tail -n 1
}

NODE_BIN=$(resolve_node || true)
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  printf 'Error: Node.js >= 20 is required.\n' >&2
  exit 1
fi

if [ -f "$ROOT_DIR/dist/cli/index.js" ]; then
  exec "$NODE_BIN" "$ROOT_DIR/bin/agy-observability-hud.mjs" uninstall "$@"
fi

INSTALLED_CLI="$HOME/.gemini/config/plugins/agy-observability-hud/bin/agy-observability-hud.mjs"
if [ -f "$INSTALLED_CLI" ]; then
  exec "$NODE_BIN" "$INSTALLED_CLI" uninstall "$@"
fi

printf 'Error: Built CLI not found in workspace or installed plugin directory.\n' >&2
exit 1
