# AntigravityCLIHUD 项目规范

@docs/project-conventions.md

本文件是 `AntigravityCLIHUD`（插件名 `agy-observability-hud`）的开发代理入口，补充本仓库特有的约定。编码、评审、提交或写文档前，若工具未自动展开上方的 `@` 引用，先读取 [docs/project-conventions.md](docs/project-conventions.md)。本文件与通用规范冲突时以本文件为准，用户当前要求优先于两者。

## 已定约定

- **产品定位**：面向 `agy`（Antigravity CLI）的实时观测 HUD，采用「Antigravity 原生插件 + `statusLine` 命令」双通道模式，基于 Node.js 20+ 与严格模式 TypeScript，运行时零第三方依赖，目标平台为 macOS/POSIX 终端（兼容 Linux/Windows 路径约定）。
- **模块边界与契约文件**：`src/` 下每个模块目录均以 `doc.ts`（仅含 `@packageDocumentation` 块注释与 `export {};`）作为唯一注释文件，其余 `.ts` 文件保持零注释且单文件不超过 500 行、单函数不超过 50 行：
  - [src/doc.ts](src/doc.ts)：端到端只读渲染数据流总契约
  - [src/config/doc.ts](src/config/doc.ts)：全局与项目级配置加载、校验及向导
  - [src/statusline/doc.ts](src/statusline/doc.ts)：`stdin` 多版本协议解析与有界 Git/MCP 工作区探测
  - [src/transcript/doc.ts](src/transcript/doc.ts)：`transcript.jsonl` 增量有界读取
  - [src/quota/doc.ts](src/quota/doc.ts)：多 Provider Quota 归一化与有界 TTL 缓存
  - [src/session/doc.ts](src/session/doc.ts)：会话隔离持久化（原子锁写）与被动生命周期钩子
  - [src/metrics/doc.ts](src/metrics/doc.ts)：速度、TTFT、上下文压力、多轮耗时与成本计算
  - [src/renderer/doc.ts](src/renderer/doc.ts)：ANSI 宽度裁剪、主题与中英文终端渲染
  - [src/installer/doc.ts](src/installer/doc.ts)：备份、防覆盖安装、启停切换与 `doctor` 诊断
  - [src/cli/doc.ts](src/cli/doc.ts)：非阻塞 `stdin` 读取与 CLI 子命令路由
- **业务不变量**：
  1. 渲染热路径（`statusLine` / `title`）禁止发起网络请求或同步阻塞调用；外部额度默认被动消费原生 `stdin.quota`（不自动后台轮询 `agy -p`，仅显式 `sync-quota` 时单次触发），模型定价消费未过期的本地 `pricing-cache.json`（仅在 `sync-pricing` / `install` 离线拉取公开 LiteLLM 表）。
  2. 严禁提取/复用 Antigravity OAuth 凭据直连 Google 内部接口，严禁拦截/修改 `agy` 运行时流量或二进制；严格限定在官方允许的 `statusLine`、`title`、被动 `hooks` 与本地只读 `transcript.jsonl` 契约内运行。
  3. 禁止伪造 TTFT、流式生成速度、额度或未定价模型费用；缺失时输出 `--` / `N/A`（compact 模式下无真实 TTFT 时隐藏占位），并明确区分 `Gen` 与 `Eff` 吞吐。
  4. 上下文窗口占用量严格取单步活跃上下文，禁止用会话累计 Token 替代。
  5. `hooks.json` 禁止注册 `PreToolUse`，不得介入工具权限决策。
  6. 修改 `~/.gemini/antigravity-cli/settings.json` 前必须备份，不静默覆盖第三方 `statusLine` 或 `title`，调试输出严格脱敏凭据与邮箱。
- **命令入口**：
  - 类型检查：`node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`
  - 编译：`node ./node_modules/typescript/bin/tsc -p tsconfig.json`
  - 测试：`node ./node_modules/typescript/bin/tsc -p tsconfig.test.json && node --test dist-test/tests/*.test.js`
  - 插件严格校验：`agy plugin validate ~/.gemini/config/plugins/agy-observability-hud --strict --json`
- **文件与文档维护**：
  - 根目录 `CLAUDE.md` 是指向 `AGENTS.md` 的软链接，入口规则只在 `AGENTS.md` 维护。
  - 长期技术决策记录于 [docs/adr/0001-observability-hud-architecture.md](docs/adr/0001-observability-hud-architecture.md)。
  - 外部依赖台账维护于 [docs/dependencies.md](docs/dependencies.md)。
