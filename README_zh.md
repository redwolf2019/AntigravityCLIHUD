<div align="center">
  <img src="assets/logo.svg" alt="Antigravity CLI HUD Logo" width="64" height="64" />
  <h1>Antigravity CLI HUD</h1>
  <p><strong>面向 Antigravity CLI（<code>agy</code>）的实时终端观测 HUD 与 <code>statusLine</code> 原生插件（<code>agy-observability-hud</code>）</strong></p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20-339933.svg" alt="Node.js >= 20" />
    <img src="https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg" alt="零运行时依赖" />
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6.svg" alt="TypeScript 严格模式" />
  </p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
</div>

<p align="center">
  <img src="assets/hud-preview.svg" alt="Antigravity CLI HUD 终端预览" width="900" />
</p>

## 为什么做这个插件

在 `agy` 里跑多轮编码任务时，经常得翻日志或切命令确认几件事：Agent 有没有卡在工具审批上、当前上下文快不快满、正在用的模型还剩多少额度、这轮会话大概花了多少。

`agy-observability-hud` 通过 Antigravity CLI 官方的 `statusLine` 和 `title` 通道，把这些状态直接画在终端底部和标签页标题里。平时保持低饱和配色，碰到待审批工具、高上下文水位、工具报错或低额度时，才用高对比色和符号标出来。

## 核心能力与工程原则

- **状态左置与防截断布局**：把 Agent 状态和待审批提示（`⚠ 待审批(工具名)`）固定在 L1 最左侧，紧接模型、推理等级、项目名和 Git 分支。行内用双空格隔开同组字段，组间只留一根 `│`，从 40 列到 160+ 列分屏都不会把关键状态截掉。
- **如实报告指标**：区分精确生成速度（`生成` / `Gen`，仅在有真实 TTFT 时计算）和有效吞吐（`吞吐` / `Eff`）。`compact` 模式下缺失 TTFT 会自动隐藏占位；订阅账号的费用标明 `等效API`，内部未定价模型显示 `N/A`。
- **单步活跃上下文**：只统计当前活跃上下文占用量，不用会话累计 Token 冒充。支持 `70%` / `85%` / `95%` 三档压力告警和 `>200K` 阶梯计费提示；进度条在低于 100% 时都会留出空位，避免提前画满造成误判。
- **当前模型优先的额度监控**：默认被动读取原生 `stdin.quota`，也支持通过 `sync-quota` 手动刷新本地缓存。当前活跃模型的额度池排在第一位，标明剩余方向（`剩74%`）、带单位重置倒计时（`↻ 2h50m`）和缓存年龄（`(缓存 3m)`），窄屏折叠时保留 `+N` / `+N(1!)` 溢出提示。
- **双通道终端标题**：同步输出纯文本单行窗口标题（`[! 待审批] · AntigravityCLIHUD · Gemini 2.5 Pro · 93% · +2排队`），切到其他终端窗格也能第一时间看到阻塞审批。
- **零运行时依赖与终端安全**：基于 Node.js 20+ 和严格模式 TypeScript，运行时没有第三方依赖。按 Unicode 字素簇计算显示宽度，清洗 VT 转义序列与 Unicode 双向控制符，支持中英文、`dark`/`light`/`NO_COLOR`/`FORCE_COLOR` 及 Unicode/Nerd Font/ASCII 回退。

## 环境要求

- Node.js `>= 20.0.0`
- Antigravity CLI（`agy`，已验证 `1.5.9`）
- macOS / POSIX 终端（兼容 Linux 与 Windows 路径约定）

## 快速安装

### 方式一：从源码安装（推荐）

```sh
git clone https://github.com/redwolf2019/AntigravityCLIHUD.git
cd AntigravityCLIHUD
npm install
./install.sh
```

### 方式二：从 GitHub Releases 下载预编译包

在 [Releases](https://github.com/redwolf2019/AntigravityCLIHUD/releases) 下载对应版本压缩包，解压后直接执行 `./install.sh`（包内已含 `dist/`，无需运行 `npm install`）：

```sh
unzip agy-observability-hud-v1.0.0.zip -d agy-observability-hud
cd agy-observability-hud
./install.sh
```

### `./install.sh` 会做哪些事

1. 若本地已安装 `typescript`，重新编译 `dist/`。
2. 将 `plugin.json`、`hooks.json`、`skills/`、`bin/`、`dist/`、`assets/` 同步至 `~/.gemini/config/plugins/agy-observability-hud/`。
3. 修改 `~/.gemini/antigravity-cli/settings.json` 前，在 `~/.gemini/antigravity-cli/agy-observability-hud/backups/` 生成时间戳备份，并把原有的 `statusLine` 与 `title` 原样写入 `previous-statusline.json` / `previous-title.json`。
4. 检测到第三方 `statusLine` 或 `title` 时会中止覆盖，只有显式传入 `--force` 才会替换。
5. 配置 `bin/statusline.sh` 与 `bin/title.sh`（加 `--no-title` 可跳过标题配置），在 `~/.local/bin/agy-observability-hud` 建立 CLI 链接，并离线预热 LiteLLM 模型费率缓存（加 `--no-sync-pricing` 可跳过）。
6. 默认**不会**在安装阶段自动调用 `agy -p "/quota"`，仅当显式传入 `--sync-quota` 时才执行单次刷新。

在 `agy` 交互会话内可随时通过原生命令开关状态栏：

```text
/statusline status
/statusline off
/statusline on
```

## 布局模式一览

| 模式 | 行数 | 适用场景 |
| --- | --- | --- |
| `compact`（默认） | 活跃 5 行 / 冷启动 2–3 行 | 日常编码，适配 60–140 列分屏 |
| `minimal` | 2 行 | 极窄窗格或需要最大化对话区域 |
| `full` | 活跃 6–9 行 / 冷启动 3–4 行 | 深度排障（Token 明细、多档均速、分步耗时、多行额度、费用拆分） |

### 冷启动就绪态（`compact`，自动折叠）

```text
◐ 空闲 │ Claude Sonnet 4.5 High  AntigravityCLIHUD ⎇ main │ Anthropic · Pro
上下文 --  额度 N/A  会话 00:12
```

### 精简模式（`minimal`）

```text
⚠ 待审批(execute_sql) │ Gemini 2.5 Pro XHigh  AntigravityCLIHUD ⎇ @hotfix/inc-948*
⚡ 88.4 tok/s │ 上下文 93% ⚠  ✕ 额度 已耗尽 │ 任务 03:14
```

### 完整模式（`full`，100+ 列）

```text
● 调用工具(run_command) │ Claude Sonnet 4.5 High  AntigravityCLIHUD ⎇ feat/hud-layout* │ Anthropic · Pro
~/MyProjects/AntigravityCLIHUD  Refactor HUD layout & quota bars │ 会话ID sess-9a1b2c…  模式 auto  沙箱 开
输入 18.4K  输出 1.2K  缓存读 39.1K (78%)  缓存写 4.2K  累计 312K
吞吐 46.8 tok/s  生成 N/A  TTFT -- │ 本轮均速 41.2 tok/s  近期均速(5) 44.5 tok/s
上下文 104K/200K [█████░░░░░] 52.1% │ 任务 01:24  会话 23:45
请求 26.50s  模型耗时 19.20s  工具耗时 7.30s │ 活跃 06:52  空闲 16:53
Claude/GPT 5h [██████░░] 剩74% ↻ 2h50m │ 每周 [█████░░░] 剩62% ↻ 3d02h │ Google 5h [███████░] 剩92% ↻ 3h55m
工具 14  子代理 2(1运行)  MCP 3  后台 1 │ 等效API $1.86  本轮 $0.14  入/出/缓 $0.92/$0.74/$0.20
```

## 常用 CLI 命令

安装后可直接运行 `agy-observability-hud`（若 `~/.local/bin` 未加入 `PATH`，可直接执行 `~/.gemini/config/plugins/agy-observability-hud/bin/agy-observability-hud.mjs`）：

```sh
agy-observability-hud doctor          # 检查 Node、agy、插件清单、settings.json 与缓存状态
agy-observability-hud configure       # 启动交互式配置向导
agy-observability-hud config show     # 查看合并后的全局与项目级有效配置
agy-observability-hud config set mode=full language=zh theme=dark
agy-observability-hud sync-pricing    # 离线同步 LiteLLM 模型单价缓存（含 >200K 阶梯价）
agy-observability-hud sync-quota      # （可选）手动单次刷新额度缓存，默认被动消费 stdin.quota
agy-observability-hud stats --days=7  # 纯离线汇总最近 N 天的会话、Token、工具与等效费用
agy-observability-hud disable         # 暂停状态栏（不卸载插件）
agy-observability-hud enable          # 重新启用状态栏
```

## 配置文件

- **全局配置**：`~/.gemini/antigravity-cli/agy-observability-hud/config.json`（可通过环境变量 `AGY_HUD_HOME` 覆写存储根目录）
- **项目级覆盖**：`<projectDir>/.agy-observability-hud.json` 或 `<projectDir>/.agents/agy-observability-hud.json`

完整字段及默认值（`mode`、`language`、`theme`、`glyphs`、18 项 `sections.*` 开关、`thresholds.*`、`cache.*`、`privacy.*`、`customPricing`、`debug`）见 [config.example.json](config.example.json)。

## 数据来源、安全边界与已知限制

- **渲染热路径隔离**：`statusLine` 和 `title` 渲染期间不发起网络请求或同步阻塞 I/O，端到端测试中子进程中位耗时低于 `100ms`。
- **不碰凭据与流量**：不读取或复用 Antigravity OAuth 凭据，不直连 Google 内部接口，也不包裹或修改 `agy` 二进制。
- **仅注册被动钩子**：`hooks.json` 只监听 `SessionStart`、`PreInvocation`、`PostInvocation`、`PostToolUse` 和 `Stop` 用于采集毫秒耗时与工具失败数，没有注册 `PreToolUse`，不会介入工具权限审批。
- **有界本地读取**：分步 Token 与工具执行区间按持久化 `byteOffset` 从 `transcript.jsonl` 增量读取，单次受 `maxTranscriptReadBytes`（默认 `262144` 字节）限制。
- **已知 `agy` CLI 限制**：`agy 1.5.9` 尚未在钩子或 `transcript.jsonl` 中提供首字到达（TTFT）时间戳，因此 `compact` 模式隐藏 TTFT 占位并将主速度标为 `吞吐`（`Eff`）；待后续上游版本暴露 `ttft_ms` 或 `first_token_at` 后，会自动切回精确生成速度（`Gen`）。

长期架构决策与模块契约见 [ADR 0001](docs/adr/0001-observability-hud-architecture.md)。

## 卸载与恢复原配置

```sh
./uninstall.sh
```

`uninstall.sh` 会移除 `~/.gemini/config/plugins/agy-observability-hud/`，按备份精确恢复安装前的 `statusLine` 和 `title` 配置；个人 `config.json` 与备份目录默认保留，需要彻底清理时追加 `--purge`。

## 开发、测试与贡献

```sh
npm run typecheck
npm run build
npm test
agy plugin validate ~/.gemini/config/plugins/agy-observability-hud --strict --json
```

欢迎在 [github.com/redwolf2019/AntigravityCLIHUD](https://github.com/redwolf2019/AntigravityCLIHUD) 提交 Issue 或 Pull Request。提交前请保持运行时零第三方依赖，并确保 `npm test`（含仓库代码规范检查）全部通过。

## 许可证

MIT，详见 [LICENSE](LICENSE)。
