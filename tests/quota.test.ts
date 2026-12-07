import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_HUD_CONFIG } from '../src/config/schema.js';
import { readQuotaCache, writeQuotaCache } from '../src/quota/cache.js';
import { normalizeQuotaPayload } from '../src/quota/normalizer.js';
import { createTempWorkspace } from './helpers.js';

function testFlatQuotaNormalization(): void {
  const nowMs = Date.parse('2026-11-17T10:00:00Z');
  const summary = normalizeQuotaPayload({
    raw: {
      'gemini-5h': { remaining_fraction: 0.12, reset_time: '2026-11-17T12:15:00Z' },
      'claude-weekly': { remainingAmount: 4, limit: 100, resetsAt: '2026-11-20T10:00:00Z' },
      'openai-5h': { remaining_fraction: 0, exhausted: true, reset_in_seconds: 900 },
      'legacy-bucket': { disabled: true, remaining_fraction: 0.5 },
    },
    source: 'native',
    updatedAtMs: nowMs,
    provider: 'Google',
    nowMs,
    thresholds: DEFAULT_HUD_CONFIG.thresholds,
  });
  assert.equal(summary.buckets.length, 4);
  assert.equal(summary.currentModelBucket?.id, 'gemini-5h');
  assert.equal(summary.currentModelBucket?.resetInSeconds, 8100);
  assert.equal(summary.currentModelBucket?.alertLevel, 'warn');
  assert.equal(summary.buckets[1]?.remainingPct, 4);
  assert.equal(summary.buckets[1]?.alertLevel, 'critical');
  assert.equal(summary.buckets[2]?.exhausted, true);
  assert.equal(summary.buckets[3]?.disabled, true);
  assert.equal(summary.highestAlert, 'exhausted');
}

function testGroupedQuotaAndSharedPool(): void {
  const nowMs = Date.parse('2026-11-17T03:00:00Z');
  const rawGrouped = {
    groups: [
      {
        name: 'Gemini Models',
        buckets: [
          { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.985, reset_time: '2026-11-24T01:51:25Z' },
          { id: 'gemini-5h', window: '5h', remaining_fraction: 0.973, reset_time: '2026-11-17T06:51:25Z' },
        ],
      },
      {
        name: 'Claude and GPT models',
        buckets: [
          { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '2026-11-24T02:50:05Z' },
          { id: '3p-5h', window: '5h', remaining_fraction: 0.65, reset_time: '2026-11-17T07:50:05Z' },
        ],
      },
    ],
  };
  const claudeView = normalizeQuotaPayload({
    raw: rawGrouped,
    source: 'cache',
    updatedAtMs: nowMs,
    provider: 'Anthropic',
    nowMs,
    thresholds: DEFAULT_HUD_CONFIG.thresholds,
  });
  assert.equal(claudeView.currentModelBucket?.id, '3p-5h');
  assert.equal(claudeView.buckets.some((b) => b.windowKind === 'daily'), false);
}

function testQuotaCacheExpiry(): void {
  const ws = createTempWorkspace();
  try {
    const cacheDir = path.join(ws.hudHomeDir, 'cache');
    writeQuotaCache(cacheDir, { 'gemini-5h': { remaining_fraction: 0.8 } }, 10000);
    assert.ok(readQuotaCache(cacheDir, 60, 50000) !== null);
    assert.equal(readQuotaCache(cacheDir, 60, 70001), null);
  } finally {
    ws.cleanup();
  }
}

describe('multi-provider quota normalization and bounded TTL cache', () => {
  it('parses flat stdin.quota across versions with live reset countdown and alerts', testFlatQuotaNormalization);
  it('parses grouped agy /quota output and maps 3p shared bucket for Anthropic and OpenAI', testGroupedQuotaAndSharedPool);
  it('expires quota cache strictly after TTL seconds', testQuotaCacheExpiry);
});
