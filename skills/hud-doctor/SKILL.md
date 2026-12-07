---
name: hud-doctor
description: Diagnose, configure, and troubleshoot the agy-observability-hud statusLine plugin and quota cache in Antigravity CLI.
---

# HUD Doctor

Use this skill when the user asks to inspect, diagnose, switch mode/language, or refresh quota for `agy-observability-hud`.

## Diagnostic Commands

Run via `agy-observability-hud` (or `~/.gemini/config/plugins/agy-observability-hud/bin/agy-observability-hud.mjs`):

1. Full diagnostics: `agy-observability-hud doctor`
2. Refresh LiteLLM model pricing cache (offline public JSON): `agy-observability-hud sync-pricing`
3. View offline local usage statistics: `agy-observability-hud stats --days=7`
4. Optional manual quota cache refresh (not needed when native `stdin.quota` is present): `agy-observability-hud sync-quota`
5. Inspect effective config: `agy-observability-hud config show`
6. Switch display mode or language: `agy-observability-hud config set mode=compact language=zh`
7. Disable or re-enable statusLine and title without uninstalling: `agy-observability-hud disable` / `agy-observability-hud enable`
