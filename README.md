<div align="center">
  <img src="assets/logo.svg" alt="Antigravity CLI HUD logo" width="64" height="64" />
  <h1>Antigravity CLI HUD</h1>
  <p><strong>Real-time terminal observability HUD &amp; <code>statusLine</code> plugin (<code>agy-observability-hud</code>) for Antigravity CLI (<code>agy</code>)</strong></p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20-339933.svg" alt="Node.js >= 20" />
    <img src="https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg" alt="Zero Runtime Dependencies" />
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6.svg" alt="TypeScript Strict" />
  </p>
  <p>
    <strong>English</strong> · <a href="README_zh.md">简体中文</a>
  </p>
</div>

<p align="center">
  <img src="assets/hud-preview.svg" alt="Antigravity CLI HUD terminal preview" width="900" />
</p>

## Why This Exists

During multi-turn `agy` coding sessions, checking whether the agent is blocked on tool approval, how full the active context window is, how much quota remains before reset, and what the session costs usually means scrolling back or running slash commands mid-task.

`agy-observability-hud` draws those signals directly in Antigravity CLI's official `statusLine` and `title` channels. Normal telemetry stays quiet; pending approvals, high context occupancy, tool failures, and low or exhausted quotas stand out immediately.

## Capabilities & Design Principles

- **State-First, Clip-Safe Header**: Pins agent state and pending approvals (`⚠ Approve?(tool)`) to the left edge of line 1 alongside model, reasoning effort, repository name, and Git branch. Two-tier spacing (double space inside groups, single `│` between groups) stays legible from 40 to 160+ columns.
- **Honest Metrics**: Separates exact generation speed (`Gen`, shown only when real TTFT is present) from effective throughput (`Eff`). Missing `TTFT` stays hidden in `compact` mode; subscription estimates are labeled `Est. Cost`, and unpriced internal models render `N/A`.
- **Single-Step Active Context**: Tracks active prompt occupancy against the model window with `70%` / `85%` / `95%` pressure alerts and `>200K` tier warnings, never substituting cumulative session tokens. Non-100% progress bars always leave at least one empty cell.
- **Active-Model Quotas**: Reads native `stdin.quota` passively (or a local cache refreshed on demand via `sync-quota`). The active model's bucket comes first, with explicit remaining labels (`74% left`), unit-tagged reset timers (`↻ 2h50m`), cache age (`(cached 3m)`), and `+N` / `+N(1!)` overflow badges on narrow panes.
- **Plain-Text Terminal Title**: Mirrors blocking state into the window or tab title (`[! Approve?] · repo · model · 93% · +2Q`) so approvals stay visible when switching panes.
- **Zero Runtime Dependencies**: Runs on Node.js 20+ with strict TypeScript and zero third-party runtime packages. Measures width by Unicode grapheme clusters, strips VT escapes and Unicode Bidi spoofing marks, and supports `en`/`zh`, `dark`/`light`/`NO_COLOR`/`FORCE_COLOR`, plus Unicode/Nerd Font/ASCII fallbacks.

## Requirements

- Node.js `>= 20.0.0`
- Antigravity CLI (`agy`, verified on `1.5.9`)
- macOS or POSIX terminal (compatible with Linux and Windows path conventions)

## Quick Start

### Option 1: Install from Source (Recommended)

```sh
git clone https://github.com/redwolf2019/AntigravityCLIHUD.git
cd AntigravityCLIHUD
npm install
./install.sh
```

### Option 2: Install from GitHub Releases

Download the prebuilt archive from [Releases](https://github.com/redwolf2019/AntigravityCLIHUD/releases), extract it, and run `./install.sh` (no `npm install` needed when `dist/` is already included):

```sh
unzip agy-observability-hud-v1.0.0.zip -d agy-observability-hud
cd agy-observability-hud
./install.sh
```

### What `./install.sh` Does

1. Compiles `dist/` via TypeScript if `node_modules/typescript` is present.
2. Stages plugin files (`plugin.json`, `hooks.json`, `skills/`, `bin/`, `dist/`, `assets/`) to `~/.gemini/config/plugins/agy-observability-hud/`.
3. Backs up `~/.gemini/antigravity-cli/settings.json` with a timestamp under `~/.gemini/antigravity-cli/agy-observability-hud/backups/` and saves any prior `statusLine` and `title` settings for exact restoration.
4. Refuses to overwrite an existing third-party `statusLine` or `title` unless `--force` is passed.
5. Registers `bin/statusline.sh` and `bin/title.sh` (skip title via `--no-title`), links `~/.local/bin/agy-observability-hud`, and pre-syncs offline LiteLLM model pricing rates (skip via `--no-sync-pricing`).
6. Does **not** run `agy -p "/quota"` automatically during install unless `--sync-quota` is explicitly passed.

Inside an `agy` session, you can toggle the status line anytime:

```text
/statusline status
/statusline off
/statusline on
```

## Layout Modes

| Mode | Lines | Best For |
| --- | --- | --- |
| `compact` *(default)* | 5 lines active / 2–3 lines cold start | Daily coding across 60–140 col panes |
| `minimal` | 2 lines | Ultra-narrow splits or minimal vertical footprint |
| `full` | 6–9 lines active / 3–4 lines cold start | Deep telemetry (token breakdown, step timings, multi-row quotas, cost split) |

### Cold Start (`compact`, auto-collapsed)

```text
◐ Idle │ Claude Sonnet 4.5 High  AntigravityCLIHUD ⎇ main │ Anthropic · Pro
Context --  Quota N/A  Session 00:12
```

### Minimal Mode (`minimal`)

```text
⚠ Approve?(execute_sql) │ Gemini 2.5 Pro XHigh  AntigravityCLIHUD ⎇ @hotfix/inc-948*
⚡ 88.4 tok/s │ Context 93% ⚠  ✕ Quota Exhausted │ Task 03:14
```

### Full Mode (`full`, 120+ cols)

```text
● Tool Use(run_command) │ Claude Sonnet 4.5 High  AntigravityCLIHUD ⎇ feat/hud-layout* │ Anthropic · Pro
~/MyProjects/AntigravityCLIHUD  Refactor HUD layout & quota bars │ SID sess-9a1b2c…  mode auto  sandbox on
In 18.4K  Out 1.2K  Cache 39.1K (78%)  CacheW 4.2K  Tot 312K
Eff 46.8 tok/s  Gen N/A  TTFT -- │ TurnAvg 41.2 tok/s  Avg(5) 44.5 tok/s  SessAvg(excl.idle) 40.1 tok/s
Context 104K/200K [██████░░░░░░] 52.1% │ Task 01:24  Session 23:45
Req 26.50s  Model 19.20s  ToolTime 7.30s │ Active 06:52  Idle 16:53
Claude/GPT 5h [██████░░] 74% left ↻ 2h50m │ Weekly [█████░░░] 62% left ↻ 3d02h │ Google 5h [███████░] 92% left ↻ 3h55m
Tools 14  Agents 2(1run)  MCP 3  BgTasks 1  Artifacts 2 │ Est. Cost $1.86  Turn $0.14  I/O/C $0.92/$0.74/$0.20
```

## CLI Commands

After installation, invoke `agy-observability-hud` (or `~/.gemini/config/plugins/agy-observability-hud/bin/agy-observability-hud.mjs` if `~/.local/bin` is not on your `PATH`):

```sh
agy-observability-hud doctor          # Check Node, agy, plugin manifest, settings.json, and caches
agy-observability-hud configure       # Interactive setup wizard
agy-observability-hud config show     # Print merged global + project configuration
agy-observability-hud config set mode=full language=zh theme=dark
agy-observability-hud sync-pricing    # Refresh offline LiteLLM model pricing cache (with >200K tiers)
agy-observability-hud sync-quota      # Optional manual quota refresh (default consumes stdin.quota passively)
agy-observability-hud stats --days=7  # Offline summary of local sessions, tokens, tools, and est. cost
agy-observability-hud disable         # Pause statusLine without uninstalling
agy-observability-hud enable          # Re-enable statusLine
```

## Configuration

- **Global config**: `~/.gemini/antigravity-cli/agy-observability-hud/config.json` (override root directory via `AGY_HUD_HOME`)
- **Project overrides**: `<projectDir>/.agy-observability-hud.json` or `<projectDir>/.agents/agy-observability-hud.json`

All configuration keys (`mode`, `language`, `theme`, `glyphs`, 18 `sections.*` toggles, `thresholds.*`, `cache.*`, `privacy.*`, `customPricing`, and `debug`) are listed with defaults in [config.example.json](config.example.json).

## Data Sources, Security & CLI Limits

- **Hot-Path Isolation**: Rendering (`statusLine` / `title`) makes no network calls or blocking sync I/O; median subprocess latency stays under `100ms` in end-to-end tests.
- **No Credential or Traffic Interception**: Never reads or reuses Antigravity OAuth tokens, never calls private Google endpoints, and never wraps or modifies the `agy` binary.
- **Passive Hooks Only**: Registers `SessionStart`, `PreInvocation`, `PostInvocation`, `PostToolUse`, and `Stop` to capture millisecond timings and tool error counts. `PreToolUse` is deliberately omitted so tool approval policies are never altered.
- **Bounded Local Reads**: Step tokens and tool intervals are read incrementally from `transcript.jsonl` by persisted `byteOffset`, capped at `maxTranscriptReadBytes` (`262144` bytes per tick by default).
- **Known `agy` CLI Limitation**: `agy 1.5.9` does not emit first-streaming-token timestamps (`ttft_ms` or `first_token_at`) to hooks or `transcript.jsonl`. Until upstream exposes TTFT, `compact` hides the TTFT placeholder and displays effective throughput (`Eff`); once `agy` emits real TTFT, exact generation speed (`Gen`) activates automatically.

For architectural decisions and module invariants, see [ADR 0001](docs/adr/0001-observability-hud-architecture.md).

## Uninstalling

```sh
./uninstall.sh
```

Removes `~/.gemini/config/plugins/agy-observability-hud/`, restores your exact prior `statusLine` and `title` settings from backup, and keeps your personal `config.json` and backups intact unless `--purge` is passed.

## Development & Contributing

```sh
npm run typecheck
npm run build
npm test
agy plugin validate ~/.gemini/config/plugins/agy-observability-hud --strict --json
```

Issues and pull requests are welcome at [github.com/redwolf2019/AntigravityCLIHUD](https://github.com/redwolf2019/AntigravityCLIHUD). Please keep runtime dependencies at zero and make sure `npm test` (including repository code-convention checks) passes before opening a PR.

## License

MIT — see [LICENSE](LICENSE).
