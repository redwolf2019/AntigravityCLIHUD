import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject, ModelPricingRate, PricingRateTier } from '../config/schema.js';

export const DEFAULT_LITELLM_PRICING_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

const PRICING_CACHE_VERSION = 1;
const MAX_PRICING_RESPONSE_BYTES = 32 * 1024 * 1024;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PROVIDER_RANK: Readonly<Record<string, number>> = {
  gemini: 1,
  anthropic: 2,
  openai: 3,
  deepseek: 4,
  mistral: 5,
  xai: 6,
  dashscope: 7,
  vertex_ai: 8,
  'vertex_ai-language-models': 9,
};

const KNOWN_PROVIDER_PREFIX_RE =
  /^(?:gemini|anthropic|openai|deepseek|mistral|xai|dashscope|vertex_ai|vertex_ai-language-models)\//;

export interface PricingCacheRecord {
  version: number;
  updatedAtMs: number;
  sourceUrl: string;
  modelCount: number;
  models: Record<string, ModelPricingRate>;
}

export interface SyncPricingOutcome {
  ok: boolean;
  cachePath?: string;
  modelCount?: number;
  sourceUrl?: string;
  error?: string;
}

export function resolvePricingCachePath(cacheDir: string): string {
  return path.join(cacheDir, 'pricing-cache.json');
}

function isSafeModelKey(key: string): boolean {
  return key.length > 0 && !BLOCKED_KEYS.has(key);
}

function roundPerMillion(perToken: number): number {
  return Math.round(perToken * 1_000_000 * 1_000_000) / 1_000_000;
}

function readFiniteNonNeg(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function parseAbove200kTier(
  entry: Record<string, unknown>,
  base: PricingRateTier,
): PricingRateTier | undefined {
  const inOver = readFiniteNonNeg(entry.input_cost_per_token_above_200k_tokens);
  const outOver = readFiniteNonNeg(entry.output_cost_per_token_above_200k_tokens);
  const cacheReadOver = readFiniteNonNeg(entry.cache_read_input_token_cost_above_200k_tokens);
  const cacheWriteOver = readFiniteNonNeg(entry.cache_creation_input_token_cost_above_200k_tokens);
  if (inOver === null && outOver === null && cacheReadOver === null && cacheWriteOver === null) {
    return undefined;
  }
  return {
    inputPer1M: inOver !== null ? roundPerMillion(inOver) : base.inputPer1M,
    outputPer1M: outOver !== null ? roundPerMillion(outOver) : base.outputPer1M,
    cacheReadPer1M: cacheReadOver !== null ? roundPerMillion(cacheReadOver) : base.cacheReadPer1M,
    cacheWritePer1M: cacheWriteOver !== null ? roundPerMillion(cacheWriteOver) : base.cacheWritePer1M,
  };
}

function parseLiteLLMEntryRate(entry: Record<string, unknown>): ModelPricingRate | null {
  const mode = entry.mode;
  if (typeof mode === 'string' && mode !== 'chat' && mode !== 'responses') {
    return null;
  }
  const inputPerTok = readFiniteNonNeg(entry.input_cost_per_token);
  const outputPerTok = readFiniteNonNeg(entry.output_cost_per_token);
  if (inputPerTok === null || outputPerTok === null) {
    return null;
  }
  const cacheReadPerTok = readFiniteNonNeg(entry.cache_read_input_token_cost) ?? 0;
  const cacheWritePerTok = readFiniteNonNeg(entry.cache_creation_input_token_cost) ?? 0;
  const base: PricingRateTier = {
    inputPer1M: roundPerMillion(inputPerTok),
    outputPer1M: roundPerMillion(outputPerTok),
    cacheReadPer1M: roundPerMillion(cacheReadPerTok),
    cacheWritePer1M: roundPerMillion(cacheWritePerTok),
  };
  const above200k = parseAbove200kTier(entry, base);
  return above200k ? { ...base, above200k } : base;
}

function normalizeCatalogKey(rawKey: string): string | null {
  const lower = rawKey.trim().toLowerCase();
  if (lower.length === 0 || lower === 'sample_spec' || lower.startsWith('ft:')) {
    return null;
  }
  const stripped = lower.replace(KNOWN_PROVIDER_PREFIX_RE, '');
  if (!isSafeModelKey(stripped) || stripped.includes('/')) {
    return null;
  }
  return stripped;
}

export function extractLiteLLMRates(raw: unknown): Record<string, ModelPricingRate> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const models: Record<string, ModelPricingRate> = {};
  const bestRank: Record<string, number> = {};

  for (const [rawKey, value] of Object.entries(raw)) {
    if (!isPlainObject(value)) {
      continue;
    }
    const provider = typeof value.litellm_provider === 'string' ? value.litellm_provider : '';
    const rank = PROVIDER_RANK[provider];
    if (rank === undefined) {
      continue;
    }
    const canonical = normalizeCatalogKey(rawKey);
    if (!canonical) {
      continue;
    }
    const rate = parseLiteLLMEntryRate(value);
    if (!rate) {
      continue;
    }
    const existingRank = bestRank[canonical];
    if (existingRank === undefined || rank < existingRank) {
      models[canonical] = rate;
      bestRank[canonical] = rank;
    }
  }
  return models;
}

function parseCachedRateTier(value: unknown): PricingRateTier | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const inputPer1M = readFiniteNonNeg(value.inputPer1M);
  const outputPer1M = readFiniteNonNeg(value.outputPer1M);
  if (inputPer1M === null || outputPer1M === null) {
    return null;
  }
  const cacheReadPer1M = readFiniteNonNeg(value.cacheReadPer1M) ?? 0;
  const cacheWritePer1M = readFiniteNonNeg(value.cacheWritePer1M) ?? 0;
  return { inputPer1M, outputPer1M, cacheReadPer1M, cacheWritePer1M };
}

function parseCachedRate(value: unknown): ModelPricingRate | null {
  const base = parseCachedRateTier(value);
  if (!base || !isPlainObject(value)) {
    return null;
  }
  const above200k = parseCachedRateTier(value.above200k) ?? undefined;
  return above200k ? { ...base, above200k } : base;
}

const MAX_VALID_TIMESTAMP_MS = 8.64e15;

function isValidTimestampMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_VALID_TIMESTAMP_MS;
}

export function readPricingCache(
  cacheDir: string,
  ttlSeconds: number,
  nowMs: number,
): PricingCacheRecord | null {
  if (ttlSeconds <= 0) {
    return null;
  }
  const read = readJsonFileSafe(resolvePricingCachePath(cacheDir));
  if (!read.ok || !isPlainObject(read.value)) {
    return null;
  }
  const updatedAtMs = read.value.updatedAtMs;
  if (!isValidTimestampMs(updatedAtMs)) {
    return null;
  }
  if (nowMs - updatedAtMs > ttlSeconds * 1000) {
    return null;
  }
  if (!isPlainObject(read.value.models)) {
    return null;
  }
  const models: Record<string, ModelPricingRate> = {};
  for (const [key, rawRate] of Object.entries(read.value.models)) {
    const cleanKey = key.trim().toLowerCase();
    const rate = parseCachedRate(rawRate);
    if (rate && isSafeModelKey(cleanKey)) {
      models[cleanKey] = rate;
    }
  }
  const modelCount = Object.keys(models).length;
  if (modelCount === 0) {
    return null;
  }
  const sourceUrl =
    typeof read.value.sourceUrl === 'string' && read.value.sourceUrl.trim().length > 0
      ? read.value.sourceUrl.trim()
      : DEFAULT_LITELLM_PRICING_URL;
  return {
    version: typeof read.value.version === 'number' ? read.value.version : PRICING_CACHE_VERSION,
    updatedAtMs,
    sourceUrl,
    modelCount,
    models,
  };
}

export function writePricingCache(
  cacheDir: string,
  models: Record<string, ModelPricingRate>,
  sourceUrl: string,
  nowMs: number,
): string {
  const target = resolvePricingCachePath(cacheDir);
  const payload: PricingCacheRecord = {
    version: PRICING_CACHE_VERSION,
    updatedAtMs: nowMs,
    sourceUrl,
    modelCount: Object.keys(models).length,
    models,
  };
  atomicWriteFileSync(target, `${JSON.stringify(payload)}\n`);
  return target;
}

function parsePricingUrl(rawUrl: string): { fetchUrl: string; safeLabel: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return {
      fetchUrl: parsed.toString(),
      safeLabel: `${parsed.origin}${parsed.pathname}`,
    };
  } catch {
    return null;
  }
}

export async function syncPricingFromLiteLLM(options: {
  cacheDir: string;
  nowMs: number;
  url?: string | undefined;
  timeoutMs?: number | undefined;
  fetchImpl?: typeof fetch | undefined;
}): Promise<SyncPricingOutcome> {
  const parsedUrl = parsePricingUrl(options.url ?? DEFAULT_LITELLM_PRICING_URL);
  if (!parsedUrl) {
    return { ok: false, error: 'Invalid pricing URL (must use http or https)' };
  }
  const fetcher = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 10000;
  try {
    const response = await fetcher(parsedUrl.fetchUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      return { ok: false, sourceUrl: parsedUrl.safeLabel, error: `HTTP ${response.status} ${response.statusText}`.trim() };
    }
    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_PRICING_RESPONSE_BYTES) {
      return { ok: false, sourceUrl: parsedUrl.safeLabel, error: 'Pricing catalog exceeds maximum size limit' };
    }
    const raw = (await response.json()) as unknown;
    const models = extractLiteLLMRates(raw);
    const modelCount = Object.keys(models).length;
    if (modelCount === 0) {
      return { ok: false, sourceUrl: parsedUrl.safeLabel, error: 'Pricing catalog contained zero supported chat models' };
    }
    const cachePath = writePricingCache(options.cacheDir, models, parsedUrl.safeLabel, options.nowMs);
    return { ok: true, cachePath, modelCount, sourceUrl: parsedUrl.safeLabel };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, sourceUrl: parsedUrl.safeLabel, error: message };
  }
}
