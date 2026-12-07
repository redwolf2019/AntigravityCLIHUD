# ADR-0001：agy-observability-hud 架构与指标边界

- 状态：已采纳（2026-11-17）
- 适用范围：`agy-observability-hud` 全模块实现、安装与 Antigravity CLI 集成

## 背景与实测约束

在本机 `agy 1.5.9` 与 Node.js `v24.16.0` 环境下实测确认以下事实：

1. Antigravity CLI 通过 `~/.gemini/antigravity-cli/settings.json` 中的驼峰键 `statusLine` 触发外部状态栏命令，向子进程 `stdin` 推送会话 JSON 快照，并渲染其 `stdout` 输出；`agy -p` 无头打印模式不执行 `statusLine` 命令。
2. Antigravity 插件目录位于 `~/.gemini/config/plugins/<name>/`，`hooks.json` 必须放在插件根目录；`agy plugin validate --strict` 要求钩子命令使用相对路径（如 `./bin/agy-hud-hook.sh`），而非 `${PLUGIN_ROOT}`。
3. 生命周期钩子支持 `SessionStart`、`PreInvocation`、`PostInvocation`、`PostToolUse` 与 `Stop`，均以同步方式运行。`transcript.jsonl` 中的 `created_at` 精确到秒，`agy 1.5.9` 未提供逐 Token 流式首字到达（TTFT）事件或内部模型（如 `Orchestrator (Carbon)`）的公开 API 标价。

## 决策

### 1. 插件与状态栏双通道集成

安装包以原生 Antigravity 插件形式部署到 `~/.gemini/config/plugins/agy-observability-hud/`，并在 `settings.json` 中注册 `statusLine.command` 指向插件内 `bin/statusline.sh`。`statusline.sh` 与 `agy-hud-hook.sh` 通过 `runtime-env.sh` 固化已验证的 `node` 绝对路径，避免 `sh -c` 子环境因缺少 `nvm` PATH 而失效。

```mermaid
flowchart LR
    CLI["agy 1.5.9 状态变化"] -->|"stdin JSON"| SL["statusline.sh"]
    HOOKS["Lifecycle Hooks"] -->|"stdin JSON"| HK["agy-hud-hook.sh"]
    HK -->|"原子锁写入毫秒时间戳/工具计数"| STORE["sessions/<id>.json"]
    SL --> PARSER["statusline/parser.ts"]
    SL --> TR["transcript/reader.ts (增量 byteOffset)"]
    PARSER --> ENGINE["metrics/engine.ts"]
    TR --> ENGINE
    STORE --> ENGINE
    QCACHE["quota-cache.json (有界 TTL)"] --> ENGINE
    ENGINE --> RENDER["renderer (ANSI宽度裁剪)"]
    RENDER -->|"仅输出 HUD"| STDOUT["终端状态栏"]
```

### 2. 被动钩子与零权限干预

`hooks.json` 仅注册 `SessionStart`、`PreInvocation`、`PostInvocation`、`PostToolUse`（`matcher: "*"`）与 `Stop`，**禁止注册 `PreToolUse`**。`Stop` 返回 `{"decision":"allow"}`，其余钩子返回 `{}`，只采集毫秒时间戳与去重工具错误数，绝不覆盖用户或企业策略的工具审批流。

### 3. 指标诚实性与口径隔离

- **TTFT 与输出速度**：仅当上游 `stdin` 或日志显式给出 `ttft_ms` / `first_token_at` 时计算精确 `TTFT` 与流式 `Generation Speed`；缺失时展示 `--` / `N/A`，并以独立标签 `Eff` / `吞吐` 展示基于完整请求耗时的有效吞吐量，绝不伪造流式逐 Token 速度。整秒量化差值 `< 1000ms` 且无毫秒钩子边界的步长不纳入速度样本。
- **上下文窗口占用**：严格取 `current_usage`（或最新 `PLANNER_RESPONSE` 单步上下文之和），仅在两者均缺失时按 `used_percentage * context_window_size` 反算，禁止以会话累计 Token 替代上下文占用。
- **Quota 配额**：优先读取原生 `stdin.quota`，缺失时回退未过期的 `quota-cache.json`（由 `sync-quota` 显式调用 `agy -p "/quota" --output-format json` 刷新，渲染热路径零网络请求）。动态渲染实际返回的 Provider 与窗口，不凭空生成不存在的每日或每周配额。
- **账号合规边界（2026-12-07 补充）**：依据 Google Antigravity 附加服务条款（`https://antigravity.google/terms`），插件严格限定在官方允许的未修改运行时扩展面（`statusLine`、`title`、被动 `hooks.json`、`plugin.json`、官方传入的 `transcript_path`），**禁止**提取/复用 OAuth 凭据访问内部接口、**禁止**拦截/修改运行时获取 TTFT、**禁止**后台高频轮询 `agy -p`（安装阶段默认不再自动执行 `agy -p "/quota"`，仅被动消费原生 `stdin.quota` 或由用户显式执行 `sync-quota`）。
- **成本**：优先使用 CLI 原生 `cost` 字段；缺失时按 `config.customPricing` → 未过期的本地 `pricing-cache.json`（由 `sync-pricing` 从 LiteLLM 官方定价表离线拉取并裁剪写入，支持 `>200K` 阶梯单价，热路径零网络请求）→ 内置兜底价格表，并基于本地 `transcript.jsonl` 按模型分步桶精准汇总多模型会话费用；命中订阅套餐（如 `Google AI Pro`）时标记为等效 API 估算（`Est. Cost` / `等效API`）；内部未公布定价的模型返回 `N/A`。

### 4. 安全与配置可回滚

安装阶段修改 `settings.json` 前先写入时间戳备份，遇到第三方 `statusLine` 时拒绝静默覆盖（需显式 `--force`），并将原始 `statusLine` 状态单独记录在 `backups/previous-statusline.json`，卸载时精确还原。

## 放弃的方案与触发重选条件

- **放弃常驻后台守护进程**：常驻 daemon 会增加进程管理与僵尸进程风险；改用短超时文件锁（`<= 80ms`）加原子重命名写盘，若未来需要跨终端实时共享高频状态流再评估 sidecar/daemon。
- **放弃热路径同步调用 `agy -p "/quota"`**：实测单次 CLI 子进程查询耗时数秒，必然阻塞状态栏；因此隔离到有界 TTL 缓存与显式 `sync-quota` 命令。若未来 `agy` 原生 `stdin.quota` 稳定覆盖全部 Provider 分组，可逐步弱化本地缓存兜底。
