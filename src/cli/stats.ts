import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadEffectiveConfig, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';
import { computeModelBucketsUsd } from '../metrics/pricing.js';
import { readPricingCache } from '../metrics/pricing-cache.js';
import { formatTokensCompact, formatUsd } from '../renderer/i18n.js';
import { resolveSessionsDir } from '../session/store.js';
import { ModelTokenBucket, SessionState } from '../session/types.js';

export interface OfflineUsageSummary {
  days: number;
  sessionCount: number;
  totalSteps: number;
  totalToolCalls: number;
  totalToolErrors: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  byModel: Record<string, ModelTokenBucket>;
  estimatedUsd: number | null;
}

const BLOCKED_STAT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function nonNegNum(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function mergeBucket(target: Record<string, ModelTokenBucket>, model: string, src: Record<string, unknown>): void {
  if (model.trim().length === 0 || BLOCKED_STAT_KEYS.has(model)) {
    return;
  }
  const cur = Object.prototype.hasOwnProperty.call(target, model)
    ? target[model]
    : undefined;
  const dst: ModelTokenBucket = cur ?? {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    over200kInputTokens: 0,
    over200kOutputTokens: 0,
    over200kCacheReadTokens: 0,
    over200kCacheWriteTokens: 0,
  };
  dst.inputTokens += nonNegNum(src.inputTokens);
  dst.outputTokens += nonNegNum(src.outputTokens);
  dst.cacheReadTokens += nonNegNum(src.cacheReadTokens);
  dst.cacheWriteTokens += nonNegNum(src.cacheWriteTokens);
  dst.over200kInputTokens += nonNegNum(src.over200kInputTokens);
  dst.over200kOutputTokens += nonNegNum(src.over200kOutputTokens);
  dst.over200kCacheReadTokens += nonNegNum(src.over200kCacheReadTokens);
  dst.over200kCacheWriteTokens += nonNegNum(src.over200kCacheWriteTokens);
  target[model] = dst;
}

function accumulateSessionFile(filePath: string, cutoffMs: number, out: OfflineUsageSummary): void {
  const read = readJsonFileSafe(filePath);
  if (!read.ok || !isPlainObject(read.value) || read.value.version !== 1) {
    return;
  }
  const state = read.value as unknown as Partial<SessionState>;
  const updatedAt = nonNegNum(state.lastUpdatedAtMs);
  if (updatedAt < cutoffMs) {
    return;
  }
  out.sessionCount += 1;
  const totals = isPlainObject(state.transcriptTotals) ? state.transcriptTotals : null;
  if (totals) {
    out.totalSteps += nonNegNum(totals.modelStepCount);
    out.totalInputTokens += nonNegNum(totals.inputTokens);
    out.totalOutputTokens += nonNegNum(totals.outputTokens);
    out.totalCacheReadTokens += nonNegNum(totals.cacheReadTokens);
    out.totalCacheWriteTokens += nonNegNum(totals.cacheWriteTokens);
    if (isPlainObject(totals.byModel)) {
      for (const [model, bucket] of Object.entries(totals.byModel)) {
        if (isPlainObject(bucket)) {
          mergeBucket(out.byModel, model, bucket);
        }
      }
    }
  }
  out.totalToolCalls += Math.max(nonNegNum(totals?.toolCalls), nonNegNum(state.hookToolCalls));
  out.totalToolErrors += Math.max(nonNegNum(totals?.toolErrors), nonNegNum(state.hookToolErrors));
}

export function collectOfflineUsageStats(options?: {
  homeDir?: string | undefined;
  days?: number | undefined;
  nowMs?: number | undefined;
}): OfflineUsageSummary {
  const nowMs = options?.nowMs ?? Date.now();
  const days = Math.min(365, Math.max(1, Math.round(options?.days ?? 7)));
  const loaded = loadEffectiveConfig({ homeDir: options?.homeDir });
  const sessionsDir = resolveSessionsDir(loaded.homeDir);
  const cutoffMs = nowMs - days * 86_400_000;
  const summary: OfflineUsageSummary = {
    days,
    sessionCount: 0,
    totalSteps: 0,
    totalToolCalls: 0,
    totalToolErrors: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    byModel: {},
    estimatedUsd: null,
  };
  if (fs.existsSync(sessionsDir)) {
    for (const name of fs.readdirSync(sessionsDir)) {
      if (name.endsWith('.json')) {
        accumulateSessionFile(path.join(sessionsDir, name), cutoffMs, summary);
      }
    }
  }
  const cacheDir = path.join(loaded.homeDir, 'cache');
  const pricingCache = readPricingCache(cacheDir, loaded.config.cache.pricingTtlSeconds, nowMs);
  const cost = computeModelBucketsUsd(summary.byModel, loaded.config.customPricing, pricingCache);
  summary.estimatedUsd = cost?.totals.totalUsd ?? null;
  return summary;
}

export function formatOfflineUsageStats(summary: OfflineUsageSummary): string {
  const lines = [
    `Local HUD stats (last ${summary.days} day(s), offline):`,
    `  Sessions: ${summary.sessionCount} | Model steps: ${summary.totalSteps}`,
    `  Tokens: In ${formatTokensCompact(summary.totalInputTokens)} | Out ${formatTokensCompact(summary.totalOutputTokens)} | CacheR ${formatTokensCompact(summary.totalCacheReadTokens)} | CacheW ${formatTokensCompact(summary.totalCacheWriteTokens)}`,
    `  Tools: ${summary.totalToolCalls} (errors: ${summary.totalToolErrors})`,
    `  Est. API Equivalent: ${formatUsd(summary.estimatedUsd)}`,
  ];
  const models = Object.entries(summary.byModel);
  if (models.length > 0) {
    lines.push('  By model:');
    for (const [model, b] of models) {
      const inTok = b.inputTokens + b.over200kInputTokens;
      const outTok = b.outputTokens + b.over200kOutputTokens;
      lines.push(`    - ${model}: In ${formatTokensCompact(inTok)}, Out ${formatTokensCompact(outTok)}`);
    }
  }
  return lines.join('\n');
}
