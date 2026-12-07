import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { collectOfflineUsageStats } from '../src/cli/stats.js';
import { loadEffectiveConfig, saveGlobalConfig } from '../src/config/loader.js';
import { DEFAULT_HUD_CONFIG, normalizeHudConfig } from '../src/config/schema.js';
import { runConfigSubcommand } from '../src/config/wizard.js';
import { computeModelBucketsUsd, lookupModelPricingRate } from '../src/metrics/pricing.js';
import { readPricingCache, resolvePricingCachePath } from '../src/metrics/pricing-cache.js';
import { foldToolIntervalsIntoState, totalToolDurationMs } from '../src/metrics/timing.js';
import { readQuotaCache, resolveQuotaCachePath } from '../src/quota/cache.js';
import { renderHud } from '../src/renderer/render.js';
import { processHookPayload } from '../src/session/hooks.js';
import { createInitialSessionState, loadSessionState, resolveSessionFilePath } from '../src/session/store.js';
import { parseStatusLineJson } from '../src/statusline/parser.js';
import { resolveGitWorkspace, resolveMcpCount } from '../src/statusline/workspace.js';
import { createTempWorkspace, stripAnsi } from './helpers.js';

async function testConfigSetDoesNotLeakProjectOverride(): Promise<void> {
  const ws = createTempWorkspace();
  try {
    saveGlobalConfig({ ...DEFAULT_HUD_CONFIG, mode: 'compact', language: 'en' }, ws.hudHomeDir);
    fs.writeFileSync(path.join(ws.projectDir, '.agy-observability-hud.json'), JSON.stringify({ mode: 'full' }));
    const code = await runConfigSubcommand(['set', 'language=zh'], {
      homeDir: ws.hudHomeDir,
      projectDir: ws.projectDir,
    });
    assert.equal(code, 0);
    const globalOnly = loadEffectiveConfig({ homeDir: ws.hudHomeDir });
    assert.equal(globalOnly.config.language, 'zh');
    assert.equal(globalOnly.config.mode, 'compact');
  } finally {
    ws.cleanup();
  }
}

function testCustomPricingPreservesAbove200kTier(): void {
  const cfg = normalizeHudConfig({
    customPricing: {
      'my-model': {
        inputPer1M: 2,
        outputPer1M: 8,
        cacheReadPer1M: 0.2,
        cacheWritePer1M: 0,
        above200k: { inputPer1M: 4, outputPer1M: 16, cacheReadPer1M: 0.4, cacheWritePer1M: 0 },
      },
    },
  });
  assert.equal(cfg.customPricing['my-model']?.above200k?.inputPer1M, 4);
  assert.equal(cfg.customPricing['my-model']?.above200k?.outputPer1M, 16);
}

function testHookTranscriptSyncPreservesLastTurnAndUserTime(): void {
  const ws = createTempWorkspace();
  try {
    const trPath = path.join(ws.projectDir, 'transcript.jsonl');
    const lines = [
      JSON.stringify({ type: 'USER_INPUT', created_at: '2026-12-07T01:00:00Z', content: 'hi' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-07T01:00:02Z',
        model: 'gemini-4-neon-high',
        input_tokens: 1200,
        output_tokens: 340,
        cache_read_tokens: 5000,
      }),
    ];
    fs.writeFileSync(trPath, `${lines.join('\n')}\n`);
    processHookPayload(
      JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'h-sync', transcriptPath: trPath }),
      { homeDir: ws.hudHomeDir, nowMs: 1_796_605_205_000 },
    );
    const state = loadSessionState(ws.hudHomeDir, 'h-sync', 1_796_605_206_000);
    assert.equal(state.lastTurnTokens.inputTokens, 1200);
    assert.equal(state.lastTurnTokens.outputTokens, 340);
    assert.equal(state.lastTurnTokens.cacheReadTokens, 5000);
    assert.equal(state.lastUserInputAtMs, Date.parse('2026-12-07T01:00:00Z'));
    assert.equal(state.lastTranscriptEventAtMs, Date.parse('2026-12-07T01:00:02Z'));
  } finally {
    ws.cleanup();
  }
}

function testHydrateByModelSanitizesPartialBuckets(): void {
  const ws = createTempWorkspace();
  try {
    const target = resolveSessionFilePath(ws.hudHomeDir, 'partial-bucket');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      JSON.stringify({
        version: 1,
        sessionId: 'partial-bucket',
        transcriptTotals: {
          byModel: { 'gemini-2.5-pro': { inputTokens: 1_000_000, outputTokens: 0 } },
        },
      }),
    );
    const loaded = loadSessionState(ws.hudHomeDir, 'partial-bucket', 5000);
    const calc = computeModelBucketsUsd(loaded.transcriptTotals.byModel, {});
    assert.ok(calc);
    assert.equal(Number.isFinite(calc.totals.totalUsd), true);
    assert.equal(calc.totals.totalUsd, 1.25);
  } finally {
    ws.cleanup();
  }
}

function testWorkspaceCacheSafetyAndMcpPathDedupe(): void {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      path.join(cacheDir, 'git-cache.json'),
      JSON.stringify({ [ws.projectDir]: { updatedAtMs: 9_999_999_999_999, info: null } }),
    );
    const git = resolveGitWorkspace({
      cwd: ws.projectDir,
      projectDir: ws.projectDir,
      stdinBranch: null,
      stdinDirty: null,
      cacheDir,
      ttlSeconds: 60,
      nowMs: 1000,
    });
    assert.equal(git.isRepo, false);

    const agentsDir = path.join(ws.projectDir, '.agents');
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.writeFileSync(path.join(agentsDir, 'mcp_config.json'), JSON.stringify({ mcpServers: { a: {}, b: {} } }));
    const count = resolveMcpCount({
      cwd: `${ws.projectDir}${path.sep}`,
      projectDir: ws.projectDir,
      explicitCount: null,
      cacheDir,
      ttlSeconds: 0,
      nowMs: 1000,
      geminiConfigDir: ws.geminiConfigDir,
    });
    assert.equal(count, 2);
  } finally {
    ws.cleanup();
  }
}

function testToolIntervalsFoldBeyondBound(): void {
  const state = createInitialSessionState('tool-bound', 1000);
  const incoming = [];
  for (let i = 0; i < 250; i += 1) {
    incoming.push({ startMs: i * 1000, endMs: i * 1000 + 100 });
  }
  foldToolIntervalsIntoState(state, incoming);
  assert.equal(state.mergedToolIntervals.length, 200);
  assert.equal(state.archivedToolDurationMs, 50 * 100);
  assert.equal(totalToolDurationMs(state), 250 * 100);
}

function testOutOfRangeCacheTimestampAndPrototypeSafety(): void {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(
      resolvePricingCachePath(cacheDir),
      JSON.stringify({ version: 1, updatedAtMs: 1e20, models: { 'gemini-4-neon': { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0, cacheWritePer1M: 0 } } }),
    );
    fs.writeFileSync(resolveQuotaCachePath(cacheDir), JSON.stringify({ updatedAtMs: 1e20, raw: {} }));
    assert.equal(readPricingCache(cacheDir, 3600, 1_700_000_000_000), null);
    assert.equal(readQuotaCache(cacheDir, 3600, 1_700_000_000_000), null);
    assert.equal(lookupModelPricingRate('toString', 'constructor', {}), null);
  } finally {
    ws.cleanup();
  }
}

function testStatsSanitizesCorruptNumericFieldsAndHookBom(): void {
  const ws = createTempWorkspace();
  try {
    const target = resolveSessionFilePath(ws.hudHomeDir, 'bad-nums');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      JSON.stringify({
        version: 1,
        sessionId: 'bad-nums',
        lastUpdatedAtMs: 20_000,
        hookToolCalls: 'oops',
        transcriptTotals: {
          modelStepCount: 'bad',
          inputTokens: -50,
          outputTokens: 100,
          byModel: { 'gemini-2.5-pro': { inputTokens: '999', outputTokens: 100 } },
        },
      }),
    );
    const stats = collectOfflineUsageStats({ homeDir: ws.hudHomeDir, days: 7, nowMs: 25_000 });
    assert.equal(stats.totalSteps, 0);
    assert.equal(stats.totalInputTokens, 0);
    assert.equal(stats.totalOutputTokens, 100);
    assert.equal(stats.totalToolCalls, 0);
    assert.equal(stats.byModel['gemini-2.5-pro']?.inputTokens, 0);

    const bomHook = processHookPayload(
      `\uFEFF${JSON.stringify({ hookEventName: 'Stop', conversationId: 'bom-1' })}`,
      { homeDir: ws.hudHomeDir, nowMs: 26_000 },
    );
    assert.equal(bomHook.ok, true);
    assert.deepEqual(bomHook.response, { decision: 'allow' });
  } finally {
    ws.cleanup();
  }
}

async function testZeroContextWindowEmptyConfigSetAndHomeSiblingPath(): Promise<void> {
  const parsed = parseStatusLineJson(JSON.stringify({ context_window: { context_window_size: 0 } }));
  assert.equal(parsed.contextWindow.contextWindowSize, null);

  const ws = createTempWorkspace();
  try {
    const code = await runConfigSubcommand(['set'], { homeDir: ws.hudHomeDir });
    assert.equal(code, 1);
    assert.equal(fs.existsSync(path.join(ws.hudHomeDir, 'config.json')), false);
  } finally {
    ws.cleanup();
  }

  const siblingCwd = `${os.homedir()}-work/app`;
  const rendered = stripAnsi(
    renderHud(
      {
        validInput: true, parseError: null, cliVersion: '1.5.25', sessionId: null, conversationTitle: null,
        agentName: null, vimMode: null, provider: 'Google', modelDisplayName: 'Gemini 4 Neon', effort: null,
        planTier: null, email: null, cwd: siblingCwd,
        git: { isRepo: true, repoRoot: siblingCwd, projectName: 'app', branch: 'main', dirty: false, detached: false },
        cycleMode: null, sandboxEnabled: null, terminalWidth: 120,
        tokens: { turnInputTokens: null, turnOutputTokens: null, turnCacheReadTokens: null, turnCacheWriteTokens: null, sessionTotalTokens: null, ttftMs: null, generationSpeedTokPerSec: null, effectiveThroughputTokPerSec: null, turnAvgSpeedTokPerSec: null, rollingAvgSpeedTokPerSec: null, rollingWindowSize: 5, rollingSampleCount: 0, sessionAvgActiveTokPerSec: null, headlineSpeedTokPerSec: null, headlineSpeedKind: 'none', speedSource: 'none', lastStepDurationMs: null },
        context: { windowSize: null, usedTokens: null, remainingTokens: null, usedPercentage: null, cacheHitRatioPct: null, pressureLevel: 'normal', exceeds200k: false },
        timings: { sessionDurationMs: 0, taskDurationMs: null, lastRequestDurationMs: null, modelGenerationDurationMs: null, toolExecutionDurationMs: null, agentActiveTimeMs: null, agentIdleTimeMs: null },
        quota: { source: 'none', updatedAtMs: null, buckets: [], currentModelBucket: null, highestAlert: 'ok' },
        cost: { turnUsd: null, sessionUsd: null, cumulativeUsd: null, inputUsd: null, outputUsd: null, cacheUsd: null, kind: 'none', pricingSource: null, pricingUpdatedAt: null },
        activity: { state: 'idle', toolConfirmationPending: false, pendingInputCount: 0, artifactCount: 0, subagentCount: 0, runningSubagentCount: 0, subagents: [], toolCalls: 0, toolSuccesses: 0, toolFailures: 0, currentTool: null, mcpServerCount: 0, backgroundTaskCount: 0 },
      },
      DEFAULT_HUD_CONFIG,
      { width: 120, env: { NO_COLOR: '1' } },
    ),
  );
  assert.equal(rendered.includes('~-work'), false);
}

function testNegativeAndOutOfRangeStdinNumbersAreRejected(): void {
  const parsed = parseStatusLineJson(
    JSON.stringify({
      cost: { total_usd: -3, turn_usd: -1 },
      task_count: -9,
      context_window: {
        used_percentage: 150,
        remaining_percentage: -10,
        current_usage: { input_tokens: -1, output_tokens: -5 },
      },
    }),
  );
  assert.equal(parsed.cost.totalUsd, null);
  assert.equal(parsed.cost.turnUsd, null);
  assert.equal(parsed.taskCount, null);
  assert.equal(parsed.contextWindow.usedPercentage, 100);
  assert.equal(parsed.contextWindow.remainingPercentage, null);
  assert.equal(parsed.contextWindow.currentUsage?.hasAnyField, false);
}

describe('full-project ponytail audit regressions', () => {
  it('prevents config set from leaking project overrides into global config', testConfigSetDoesNotLeakProjectOverride);
  it('preserves customPricing above200k tier during normalization', testCustomPricingPreservesAbove200kTier);
  it('retains lastTurnTokens and user timestamps when hooks read transcript first', testHookTranscriptSyncPreservesLastTurnAndUserTime);
  it('sanitizes partial byModel buckets on session hydration without NaN', testHydrateByModelSanitizesPartialBuckets);
  it('tolerates corrupt git cache entries and deduplicates trailing-slash MCP paths', testWorkspaceCacheSafetyAndMcpPathDedupe);
  it('bounds mergedToolIntervals while preserving exact total tool duration', testToolIntervalsFoldBeyondBound);
  it('rejects out-of-range cache timestamps and guards customPricing prototype lookup', testOutOfRangeCacheTimestampAndPrototypeSafety);
  it('sanitizes corrupt stats numbers and accepts UTF-8 BOM in hook payloads', testStatsSanitizesCorruptNumericFieldsAndHookBom);
  it('normalizes zero context_window_size, rejects empty config set, and avoids ~-sibling path bug', testZeroContextWindowEmptyConfigSetAndHomeSiblingPath);
  it('rejects negative stdin numbers and clamps percentages to [0, 100]', testNegativeAndOutOfRangeStdinNumbersAreRejected);
});
