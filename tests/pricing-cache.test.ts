import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { collectOfflineUsageStats } from '../src/cli/stats.js';
import { DEFAULT_HUD_CONFIG } from '../src/config/schema.js';
import { buildHudViewModel } from '../src/metrics/engine.js';
import { buildNormalizedModelKeys, computeCostMetrics } from '../src/metrics/pricing.js';
import {
  extractLiteLLMRates,
  readPricingCache,
  resolvePricingCachePath,
  syncPricingFromLiteLLM,
  writePricingCache,
} from '../src/metrics/pricing-cache.js';
import { createInitialSessionState, recordTranscriptStepTotals, saveSessionState } from '../src/session/store.js';
import { parseStatusLineJson } from '../src/statusline/parser.js';
import { GitWorkspaceInfo } from '../src/statusline/types.js';
import { TranscriptDelta } from '../src/transcript/types.js';
import { createTempWorkspace } from './helpers.js';

const EMPTY_DELTA: TranscriptDelta = {
  reset: false,
  nextOffset: 0,
  bytesRead: 0,
  truncated: false,
  sessionStartedAtMs: null,
  lastUserInputAtMs: null,
  modelSteps: [],
  toolResultCount: 0,
  toolResultErrors: 0,
  toolIntervals: [],
  lastEventAtMs: null,
};

const GIT_STUB: GitWorkspaceInfo = {
  isRepo: true,
  repoRoot: '/tmp/repo',
  projectName: 'repo',
  branch: 'main',
  dirty: false,
  detached: false,
};

const SAMPLE_LITELLM_CATALOG = {
  sample_spec: { litellm_provider: 'openai', input_cost_per_token: 1, output_cost_per_token: 2 },
  'gemini/gemini-2.5-pro': {
    litellm_provider: 'gemini',
    mode: 'chat',
    input_cost_per_token: 0.00000125,
    output_cost_per_token: 0.00001,
    cache_read_input_token_cost: 1.25e-7,
    input_cost_per_token_above_200k_tokens: 0.0000025,
    output_cost_per_token_above_200k_tokens: 0.000015,
    cache_read_input_token_cost_above_200k_tokens: 2.5e-7,
  },
  'gemini/gemini-4-neon': {
    litellm_provider: 'gemini',
    mode: 'chat',
    input_cost_per_token: 0.000003,
    output_cost_per_token: 0.000015,
    cache_read_input_token_cost: 1.5e-7,
  },
  'vertex_ai/gemini-4-neon': {
    litellm_provider: 'vertex_ai',
    mode: 'chat',
    input_cost_per_token: 0.000009,
    output_cost_per_token: 0.00009,
  },
  'claude-opus-4-6': {
    litellm_provider: 'anthropic',
    mode: 'chat',
    input_cost_per_token: 0.000005,
    output_cost_per_token: 0.000025,
    cache_read_input_token_cost: 5e-7,
    cache_creation_input_token_cost: 0.00000625,
  },
  'ft:gpt-4.1-2025-04-14': {
    litellm_provider: 'openai',
    mode: 'chat',
    input_cost_per_token: 0.000003,
    output_cost_per_token: 0.000012,
  },
  'text-embedding-3-large': {
    litellm_provider: 'openai',
    mode: 'embedding',
    input_cost_per_token: 0.00000013,
    output_cost_per_token: 0,
  },
  'perplexity/google/gemini-4-neon': {
    litellm_provider: 'perplexity',
    mode: 'chat',
    input_cost_per_token: 0.00001,
    output_cost_per_token: 0.00005,
  },
};

function makeJsonFetch(body: unknown, status = 200, statusText = 'OK'): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status, statusText })) as typeof fetch;
}

function testExtractLiteLLMRatesFilteringAndPriority(): void {
  const rates = extractLiteLLMRates(SAMPLE_LITELLM_CATALOG);
  assert.deepEqual(rates['gemini-4-neon'], {
    inputPer1M: 3,
    outputPer1M: 15,
    cacheReadPer1M: 0.15,
    cacheWritePer1M: 0,
  });
  assert.deepEqual(rates['claude-opus-4-6'], {
    inputPer1M: 5,
    outputPer1M: 25,
    cacheReadPer1M: 0.5,
    cacheWritePer1M: 6.25,
  });
  assert.equal(rates['ft:gpt-4.1-2025-04-14'], undefined);
  assert.equal(rates['text-embedding-3-large'], undefined);
  assert.equal(rates['sample_spec'], undefined);
}

function testNormalizedModelKeys(): void {
  assert.ok(buildNormalizedModelKeys('gemini-4-neon-high').includes('gemini-4-neon'));
  assert.ok(buildNormalizedModelKeys('gemini-4-hydrogen-tiered-high').includes('gemini-4-hydrogen'));
  assert.ok(buildNormalizedModelKeys('Gemini 4 Neon (High)').includes('gemini-4-neon'));
  assert.ok(buildNormalizedModelKeys('Claude Opus 4.6 (Thinking)').includes('claude-opus-4-6'));
  assert.ok(buildNormalizedModelKeys('anthropic/claude-sonnet-4-6').includes('claude-sonnet-4-6'));

  assert.equal(buildNormalizedModelKeys('Orchestrator (Carbon)').includes('gemini-4-carbon'), false);
  assert.equal(buildNormalizedModelKeys('gemini-pro-orchestrator-neon').includes('gemini-4-neon'), false);
  assert.equal(buildNormalizedModelKeys('gemini-flash-worker-agy').includes('gemini-3.8-flash'), false);
}

function testPricingCacheReadTtlAndFallback(): void {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    writePricingCache(
      cacheDir,
      { 'gemini-4-neon': { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.15, cacheWritePer1M: 0 } },
      'https://example.test/prices.json',
      10_000,
    );
    const fresh = readPricingCache(cacheDir, 3600, 20_000);
    assert.ok(fresh);
    assert.equal(fresh.modelCount, 1);
    assert.equal(fresh.models['gemini-4-neon']?.inputPer1M, 3);
    assert.equal(readPricingCache(cacheDir, 5, 20_000), null);

    fs.writeFileSync(resolvePricingCachePath(cacheDir), '{invalid json');
    assert.equal(readPricingCache(cacheDir, 3600, 20_000), null);
  } finally {
    ws.cleanup();
  }
}

async function testSyncPricingSuccessAndFailureProtection(): Promise<void> {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    const okFetch = makeJsonFetch({ 'gemini/gemini-4-neon': SAMPLE_LITELLM_CATALOG['gemini/gemini-4-neon'] });
    const synced = await syncPricingFromLiteLLM({
      cacheDir,
      nowMs: 1_700_000_000_000,
      url: 'https://example.test/litellm.json',
      fetchImpl: okFetch,
    });
    assert.equal(synced.ok, true);
    assert.equal(synced.modelCount, 1);

    const emptyRes = await syncPricingFromLiteLLM({
      cacheDir,
      nowMs: 1_700_000_005_000,
      url: 'https://example.test/empty.json',
      fetchImpl: makeJsonFetch({}),
    });
    assert.equal(emptyRes.ok, false);

    const preserved = readPricingCache(cacheDir, 3600, 1_700_000_010_000);
    assert.equal(preserved?.models['gemini-4-neon']?.outputPer1M, 15);

    const badUrlRes = await syncPricingFromLiteLLM({
      cacheDir,
      nowMs: 1_700_000_010_000,
      url: 'file:///etc/passwd',
      fetchImpl: okFetch,
    });
    assert.equal(badUrlRes.ok, false);
  } finally {
    ws.cleanup();
  }
}

async function testSyncPricingNetworkAndHttpErrors(): Promise<void> {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    const httpErrRes = await syncPricingFromLiteLLM({
      cacheDir,
      nowMs: 1_700_000_010_000,
      url: 'https://example.test/503.json',
      fetchImpl: makeJsonFetch({ error: 'down' }, 503, 'Unavailable'),
    });
    assert.equal(httpErrRes.ok, false);
    assert.match(httpErrRes.error ?? '', /503/);

    const netErrFetch = (async () => {
      throw new Error('timeout');
    }) as typeof fetch;
    const netErrRes = await syncPricingFromLiteLLM({
      cacheDir,
      nowMs: 1_700_000_010_000,
      url: 'https://example.test/timeout.json',
      fetchImpl: netErrFetch,
    });
    assert.equal(netErrRes.ok, false);
    assert.match(netErrRes.error ?? '', /timeout/);
  } finally {
    ws.cleanup();
  }
}

function testHudViewUsesLiteLLMPricingCache(): void {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    writePricingCache(
      cacheDir,
      { 'gemini-4-neon': { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.15, cacheWritePer1M: 0 } },
      'https://example.test/litellm.json',
      1000,
    );
    const parsed = parseStatusLineJson(
      JSON.stringify({
        session_id: 's-neon',
        model: { id: 'gemini-4-neon-high', display_name: 'Gemini 4 Neon (High)' },
        plan_tier: 'Google AI Pro',
        context_window: {
          total_input_tokens: 1_000_000,
          total_output_tokens: 100_000,
          context_window_size: 1_000_000,
          current_usage: { input_tokens: 100_000, output_tokens: 10_000, cache_read_input_tokens: 0 },
        },
      }),
    );
    const view = buildHudViewModel({
      parsed,
      delta: EMPTY_DELTA,
      state: createInitialSessionState('s-neon', 1000),
      git: GIT_STUB,
      mcpServerCount: 0,
      config: DEFAULT_HUD_CONFIG,
      cacheDir,
      nowMs: 2000,
    });
    assert.equal(view.cost.kind, 'api_equivalent_estimate');
    assert.equal(view.cost.pricingSource, 'LiteLLM pricing cache');
    assert.equal(view.cost.sessionUsd, 4.5);
  } finally {
    ws.cleanup();
  }
}

function testCustomPricingOverridesCacheAndCacheOverridesBuiltIn(): void {
  const cacheRecord = {
    version: 1,
    updatedAtMs: 1000,
    sourceUrl: 'https://example.test/litellm.json',
    modelCount: 2,
    models: {
      'gemini-4-neon': { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.15, cacheWritePer1M: 0 },
      'claude-opus-4-6': { inputPer1M: 5, outputPer1M: 25, cacheReadPer1M: 0.5, cacheWritePer1M: 6.25 },
    },
  };
  const baseInput = {
    nativeCost: { totalUsd: null, subagentUsd: null, turnUsd: null, estimated: null },
    planTier: null,
    pricingCache: cacheRecord,
    turnInputTokens: 1_000_000,
    turnOutputTokens: 0,
    turnCacheReadTokens: 0,
    turnCacheWriteTokens: 0,
    sessionInputTokens: 1_000_000,
    sessionOutputTokens: 0,
    sessionCacheReadTokens: 0,
    sessionCacheWriteTokens: 0,
  };
  const opusCache = computeCostMetrics({
    ...baseInput,
    modelId: 'claude-opus-4-6',
    modelDisplayName: 'Claude Opus 4.6',
    customPricing: {},
  });
  assert.equal(opusCache.sessionUsd, 5);

  const customOverride = computeCostMetrics({
    ...baseInput,
    modelId: 'gemini-4-neon-high',
    modelDisplayName: 'Gemini 4 Neon (High)',
    customPricing: { 'gemini-4-neon': { inputPer1M: 9, outputPer1M: 18, cacheReadPer1M: 0, cacheWritePer1M: 0 } },
  });
  assert.equal(customOverride.sessionUsd, 9);
  assert.equal(customOverride.pricingSource, 'config.customPricing');
}

function testTiered200kAndPerModelSessionCostAndOfflineStats(): void {
  const ws = createTempWorkspace();
  const cacheDir = path.join(ws.hudHomeDir, 'cache');
  try {
    const rates = extractLiteLLMRates(SAMPLE_LITELLM_CATALOG);
    assert.equal(rates['gemini-2.5-pro']?.above200k?.inputPer1M, 2.5);
    writePricingCache(cacheDir, rates, 'https://example.test/litellm.json', 10_000);
    const cache = readPricingCache(cacheDir, 3600, 12_000);
    assert.equal(cache?.models['gemini-2.5-pro']?.above200k?.outputPer1M, 15);

    const state = createInitialSessionState('multi-model', 10_000);
    recordTranscriptStepTotals(state.transcriptTotals, {
      stepIndex: 1, createdAtMs: 10_000, completedAtMs: 12_000, inferredCompletedAtMs: null,
      durationMs: 2000, firstTokenAtMs: null, ttftMs: null, model: 'gemini-4-neon-high',
      inputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100_000,
      thinkingTokens: 0, toolNames: [], subagentInvocations: 0, errored: false,
    });
    recordTranscriptStepTotals(state.transcriptTotals, {
      stepIndex: 2, createdAtMs: 13_000, completedAtMs: 15_000, inferredCompletedAtMs: null,
      durationMs: 2000, firstTokenAtMs: null, ttftMs: null, model: 'gemini-2.5-pro',
      inputTokens: 300_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100_000,
      thinkingTokens: 0, toolNames: [], subagentInvocations: 0, errored: false,
    });
    state.lastUpdatedAtMs = 15_000;
    saveSessionState(ws.hudHomeDir, state);

    const stats = collectOfflineUsageStats({ homeDir: ws.hudHomeDir, days: 7, nowMs: 16_000 });
    assert.equal(stats.sessionCount, 1);
    assert.equal(stats.totalSteps, 2);
    assert.ok(Math.abs((stats.estimatedUsd ?? 0) - 4.05) < 0.001);
  } finally {
    ws.cleanup();
  }
}

describe('LiteLLM pricing cache sync, normalization, and cost lookup priority', () => {
  it('filters unsupported providers/modes and prioritizes direct providers', testExtractLiteLLMRatesFilteringAndPriority);
  it('normalizes effort suffixes without false-matching internal aliases', testNormalizedModelKeys);
  it('reads fresh pricing cache, enforces TTL, and tolerates corrupt JSON', testPricingCacheReadTtlAndFallback);
  it('syncs via fetch, rejects empty/invalid responses, and preserves prior cache', testSyncPricingSuccessAndFailureProtection);
  it('handles HTTP non-2xx and network failures without throwing', testSyncPricingNetworkAndHttpErrors);
  it('uses LiteLLM pricing cache inside buildHudViewModel with effort normalization', testHudViewUsesLiteLLMPricingCache);
  it('applies customPricing > LiteLLM cache > built-in catalog priority', testCustomPricingOverridesCacheAndCacheOverridesBuiltIn);
  it('supports >200K tiered rates, multi-model session buckets, and offline stats', testTiered200kAndPerModelSessionCostAndOfflineStats);
});
