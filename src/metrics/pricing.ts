import { ModelPricingRate, PricingRateTier } from '../config/schema.js';
import { ModelTokenBucket } from '../session/types.js';
import { CostInput } from '../statusline/types.js';
import { PricingCacheRecord } from './pricing-cache.js';
import { CostKind, CostMetricsView } from './types.js';

interface CatalogEntry {
  pattern: RegExp;
  source: string;
  updatedAt: string;
  rate: ModelPricingRate;
}

const PUBLISHED_CATALOG: readonly CatalogEntry[] = [
  {
    pattern: /claude-opus-4/i,
    source: 'https://www.anthropic.com/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 15, outputPer1M: 75, cacheReadPer1M: 1.5, cacheWritePer1M: 18.75 },
  },
  {
    pattern: /claude-(sonnet-4|3-7-sonnet|3-5-sonnet)/i,
    source: 'https://www.anthropic.com/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 3, outputPer1M: 15, cacheReadPer1M: 0.3, cacheWritePer1M: 3.75 },
  },
  {
    pattern: /claude-3-5-haiku/i,
    source: 'https://www.anthropic.com/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 0.8, outputPer1M: 4, cacheReadPer1M: 0.08, cacheWritePer1M: 1 },
  },
  {
    pattern: /gemini-2\.5-pro/i,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 1.25, outputPer1M: 10, cacheReadPer1M: 0.31, cacheWritePer1M: 0 },
  },
  {
    pattern: /gemini-2\.5-flash/i,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 0.15, outputPer1M: 0.6, cacheReadPer1M: 0.0375, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bgpt-4\.1-mini\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 0.4, outputPer1M: 1.6, cacheReadPer1M: 0.1, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bgpt-4\.1\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bgpt-4o-mini\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 0.15, outputPer1M: 0.6, cacheReadPer1M: 0.075, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bgpt-4o\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 2.5, outputPer1M: 10, cacheReadPer1M: 1.25, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bo4-mini\b|\bo3-mini\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 1.1, outputPer1M: 4.4, cacheReadPer1M: 0.275, cacheWritePer1M: 0 },
  },
  {
    pattern: /\bo3\b/i,
    source: 'https://openai.com/api/pricing',
    updatedAt: '2026-11-17',
    rate: { inputPer1M: 2, outputPer1M: 8, cacheReadPer1M: 0.5, cacheWritePer1M: 0 },
  },
];

function isSubscriptionTier(planTier: string | null): boolean {
  if (!planTier) {
    return false;
  }
  const lower = planTier.toLowerCase();
  return /pro|ultra|free|plus|team|enterprise|subscription/.test(lower);
}

const PAREN_MODIFIER_RE = /\s*\((?:low|medium|med|high|xhigh|x-high|extra-high|max|thinking|reasoning|effort)\)\s*$/i;
const TRAILING_MODIFIER_RE = /-(?:tiered|effort|reasoning|thinking|x-high|extra-high|xhigh|medium|med|high|low|max)$/;
const VERSION_DOT_RE = /(\d+)\.(\d+)/g;

function addKeyVariants(seed: string, target: Set<string>): void {
  let current = seed;
  for (let i = 0; i < 4; i += 1) {
    if (current.length > 0) {
      target.add(current);
      const hyphenated = current.replace(VERSION_DOT_RE, '$1-$2');
      if (hyphenated !== current) {
        target.add(hyphenated);
      }
    }
    const stripped = current.replace(TRAILING_MODIFIER_RE, '');
    if (stripped === current) {
      break;
    }
    current = stripped;
  }
}

export function buildNormalizedModelKeys(raw: string): string[] {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return [];
  }
  const keys = new Set<string>();
  const noParen = trimmed.replace(PAREN_MODIFIER_RE, '').trim();
  const bases = [noParen];
  const slashIdx = noParen.lastIndexOf('/');
  if (slashIdx >= 0 && slashIdx + 1 < noParen.length) {
    bases.push(noParen.slice(slashIdx + 1));
  }
  for (const base of bases) {
    const slug = base.replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    addKeyVariants(slug, keys);
  }
  return [...keys];
}

function lookupCachedRate(
  candidates: string[],
  pricingCache: PricingCacheRecord | null | undefined,
): { rate: ModelPricingRate; source: string; updatedAt: string } | null {
  if (!pricingCache || pricingCache.modelCount === 0) {
    return null;
  }
  const updatedAt = new Date(pricingCache.updatedAtMs).toISOString().slice(0, 10);
  for (const text of candidates) {
    for (const key of buildNormalizedModelKeys(text)) {
      if (Object.prototype.hasOwnProperty.call(pricingCache.models, key)) {
        const rate = pricingCache.models[key];
        if (rate) {
          return { rate, source: 'LiteLLM pricing cache', updatedAt };
        }
      }
    }
  }
  return null;
}

export function lookupModelPricingRate(
  modelId: string | null,
  modelDisplayName: string,
  customPricing: Record<string, ModelPricingRate>,
  pricingCache?: PricingCacheRecord | null,
): { rate: ModelPricingRate; source: string; updatedAt: string } | null {
  const candidates = [modelId, modelDisplayName].filter((s): s is string => Boolean(s));
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(customPricing, key)) {
      const exact = customPricing[key];
      if (exact) {
        return { rate: exact, source: 'config.customPricing', updatedAt: 'user' };
      }
    }
  }
  for (const [patternKey, rate] of Object.entries(customPricing)) {
    const lowerKey = patternKey.toLowerCase();
    if (candidates.some((c) => c.toLowerCase().includes(lowerKey))) {
      return { rate, source: 'config.customPricing', updatedAt: 'user' };
    }
  }
  const cachedHit = lookupCachedRate(candidates, pricingCache);
  if (cachedHit) {
    return cachedHit;
  }
  for (const text of candidates) {
    const hit = PUBLISHED_CATALOG.find((entry) => entry.pattern.test(text));
    if (hit) {
      return { rate: hit.rate, source: hit.source, updatedAt: hit.updatedAt };
    }
  }
  return null;
}

function computeUsdBreakdown(
  inputTok: number,
  outputTok: number,
  cacheReadTok: number,
  cacheWriteTok: number,
  rate: PricingRateTier,
): UsdTotals {
  const inputUsd = (inputTok * rate.inputPer1M) / 1_000_000;
  const outputUsd = (outputTok * rate.outputPer1M) / 1_000_000;
  const cacheUsd =
    (cacheReadTok * rate.cacheReadPer1M + cacheWriteTok * rate.cacheWritePer1M) / 1_000_000;
  return { totalUsd: inputUsd + outputUsd + cacheUsd, inputUsd, outputUsd, cacheUsd };
}

interface UsdTotals {
  totalUsd: number;
  inputUsd: number;
  outputUsd: number;
  cacheUsd: number;
}

function sumSingleModelBucket(
  bucket: ModelTokenBucket,
  rate: ModelPricingRate,
): UsdTotals {
  const baseUsd = computeUsdBreakdown(
    bucket.inputTokens,
    bucket.outputTokens,
    bucket.cacheReadTokens,
    bucket.cacheWriteTokens,
    rate,
  );
  const overUsd = computeUsdBreakdown(
    bucket.over200kInputTokens,
    bucket.over200kOutputTokens,
    bucket.over200kCacheReadTokens,
    bucket.over200kCacheWriteTokens,
    rate.above200k ?? rate,
  );
  return {
    totalUsd: baseUsd.totalUsd + overUsd.totalUsd,
    inputUsd: baseUsd.inputUsd + overUsd.inputUsd,
    outputUsd: baseUsd.outputUsd + overUsd.outputUsd,
    cacheUsd: baseUsd.cacheUsd + overUsd.cacheUsd,
  };
}

export function computeModelBucketsUsd(
  modelBuckets: Record<string, ModelTokenBucket> | undefined,
  customPricing: Record<string, ModelPricingRate>,
  pricingCache?: PricingCacheRecord | null,
): { totals: UsdTotals; source: string; updatedAt: string } | null {
  const entries = modelBuckets ? Object.entries(modelBuckets) : [];
  if (entries.length === 0) {
    return null;
  }
  let inputUsd = 0;
  let outputUsd = 0;
  let cacheUsd = 0;
  let primarySource = '';
  let primaryUpdatedAt = '';
  for (const [modelName, bucket] of entries) {
    const hit = lookupModelPricingRate(modelName, modelName, customPricing, pricingCache);
    if (!hit) {
      continue;
    }
    if (!primarySource) {
      primarySource = hit.source;
      primaryUpdatedAt = hit.updatedAt;
    }
    const part = sumSingleModelBucket(bucket, hit.rate);
    inputUsd += part.inputUsd;
    outputUsd += part.outputUsd;
    cacheUsd += part.cacheUsd;
  }
  if (!primarySource) {
    return null;
  }
  return {
    totals: { totalUsd: inputUsd + outputUsd + cacheUsd, inputUsd, outputUsd, cacheUsd },
    source: primarySource,
    updatedAt: primaryUpdatedAt,
  };
}

function buildUnavailableCost(): CostMetricsView {
  return {
    turnUsd: null,
    sessionUsd: null,
    cumulativeUsd: null,
    inputUsd: null,
    outputUsd: null,
    cacheUsd: null,
    kind: 'none',
    pricingSource: null,
    pricingUpdatedAt: null,
  };
}

function buildNativeCost(
  nativeCost: CostInput,
  subscription: boolean,
  turnCalc: UsdTotals | null,
  sessionCalc: UsdTotals | null,
  pricing: { source: string; updatedAt: string } | null,
): CostMetricsView {
  const kind: CostKind =
    subscription || nativeCost.estimated === true ? 'api_equivalent_estimate' : 'native_billed';
  return {
    turnUsd: nativeCost.turnUsd ?? turnCalc?.totalUsd ?? null,
    sessionUsd: nativeCost.totalUsd,
    cumulativeUsd: nativeCost.totalUsd,
    inputUsd: sessionCalc?.inputUsd ?? null,
    outputUsd: sessionCalc?.outputUsd ?? null,
    cacheUsd: sessionCalc?.cacheUsd ?? null,
    kind,
    pricingSource: pricing ? `CLI native + ${pricing.source}` : 'Antigravity CLI native',
    pricingUpdatedAt: pricing?.updatedAt ?? null,
  };
}

export interface CostComputationInput {
  nativeCost: CostInput;
  modelId: string | null;
  modelDisplayName: string;
  planTier: string | null;
  customPricing: Record<string, ModelPricingRate>;
  pricingCache?: PricingCacheRecord | null | undefined;
  modelBuckets?: Record<string, ModelTokenBucket> | undefined;
  turnExceeds200k?: boolean | undefined;
  turnInputTokens: number;
  turnOutputTokens: number;
  turnCacheReadTokens: number;
  turnCacheWriteTokens: number;
  sessionInputTokens: number;
  sessionOutputTokens: number;
  sessionCacheReadTokens: number;
  sessionCacheWriteTokens: number;
}

function computeTurnAndSessionUsd(
  options: CostComputationInput,
  pricing: { rate: ModelPricingRate; source: string; updatedAt: string } | null,
): {
  turnCalc: UsdTotals | null;
  sessionCalc: UsdTotals | null;
  effectiveSource: { source: string; updatedAt: string } | null;
} {
  const turnTier = pricing
    ? options.turnExceeds200k && pricing.rate.above200k
      ? pricing.rate.above200k
      : pricing.rate
    : null;
  const turnCalc = turnTier
    ? computeUsdBreakdown(
        options.turnInputTokens,
        options.turnOutputTokens,
        options.turnCacheReadTokens,
        options.turnCacheWriteTokens,
        turnTier,
      )
    : null;
  const bucketCalc = computeModelBucketsUsd(options.modelBuckets, options.customPricing, options.pricingCache);
  const sessionCalc =
    bucketCalc?.totals ??
    (pricing
      ? computeUsdBreakdown(
          options.sessionInputTokens,
          options.sessionOutputTokens,
          options.sessionCacheReadTokens,
          options.sessionCacheWriteTokens,
          pricing.rate,
        )
      : null);
  return { turnCalc, sessionCalc, effectiveSource: bucketCalc ?? pricing };
}

export function computeCostMetrics(options: CostComputationInput): CostMetricsView {
  const subscription = isSubscriptionTier(options.planTier);
  const pricing = lookupModelPricingRate(
    options.modelId,
    options.modelDisplayName,
    options.customPricing,
    options.pricingCache,
  );
  const { turnCalc, sessionCalc, effectiveSource } = computeTurnAndSessionUsd(options, pricing);

  if (options.nativeCost.totalUsd !== null) {
    return buildNativeCost(options.nativeCost, subscription, turnCalc, sessionCalc, effectiveSource);
  }
  if (!effectiveSource || !sessionCalc) {
    return buildUnavailableCost();
  }
  return {
    turnUsd: turnCalc?.totalUsd ?? null,
    sessionUsd: sessionCalc.totalUsd,
    cumulativeUsd: sessionCalc.totalUsd,
    inputUsd: sessionCalc.inputUsd,
    outputUsd: sessionCalc.outputUsd,
    cacheUsd: sessionCalc.cacheUsd,
    kind: subscription ? 'api_equivalent_estimate' : 'native_billed',
    pricingSource: effectiveSource.source,
    pricingUpdatedAt: effectiveSource.updatedAt,
  };
}
