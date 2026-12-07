HUD_HOME=${AGY_HUD_HOME:-"$HOME/.gemini/antigravity-cli/agy-observability-hud"}
RUNTIME_ENV="$HUD_HOME/runtime-env.sh"

if [ -z "${AGY_HUD_NODE:-}" ] && [ -r "$RUNTIME_ENV" ]; then
  . "$RUNTIME_ENV" 2>/dev/null || true
fi

is_usable_node() {
  [ -n "${1:-}" ] && [ -x "$1" ]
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
