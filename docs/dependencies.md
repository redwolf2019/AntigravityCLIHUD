# 依赖台账

`agy-observability-hud` 在运行时保持零第三方依赖，仅使用 Node.js 20+ 内置模块（`node:fs`、`node:path`、`node:os`、`node:crypto`、`node:child_process`、`node:readline/promises`、`node:util`、`node:test`）。开发期仅引入 TypeScript 编译器与 Node 类型定义，版本在 [package.json](package.json) 中精确锁定（无 `^` 或 `~`）。

| 包名 | 作用 | 固定版本 | 作用域 | 许可证 | 升级风险 | 验证方式 |
| --- | --- | --- | --- | --- | --- | --- |
| `typescript` | 将 `src/**/*.ts` 与 `tests/**/*.ts` 编译为严格 ESM JS，并做静态类型检查 | `7.0.2` | `devDependencies` | Apache-2.0 | TS 7.0 原生编译器（`tsgo`）要求在 `tsconfig.json` 中显式声明 `"types": ["node"]`；升级前需核对 `exactOptionalPropertyTypes` 行为 | `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` |
| `@types/node` | 提供 Node.js 内置模块与 `process`/`Buffer` 类型声明 | `26.6.6` | `devDependencies` | MIT | 随目标 Node 主版本同步升级；与当前运行环境 Node `v24.16.0` 兼容 | 同上，并执行 `node --test dist-test/tests/*.test.js` |

## 开源参考说明

调研阶段对照了社区同生态仓库（`icebear0828/agy-hud`、`franksde/agy-hud`，均为 MIT 许可证）的 CLI 集成方式与展示维度。本项目全部源码、协议解析器、指标引擎、渲染器及安装脚本均基于本机 `agy 1.5.9` 实测接口从零独立实现，未复制第三方源码。
