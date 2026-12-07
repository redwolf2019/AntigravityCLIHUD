export type HudMode = 'compact' | 'full' | 'minimal';
export type HudLanguage = 'en' | 'zh';
export type HudTheme = 'auto' | 'dark' | 'light' | 'mono';
export type HudGlyphMode = 'auto' | 'unicode' | 'nerd' | 'ascii';

export interface HudSectionsConfig {
  model: boolean;
  provider: boolean;
  effort: boolean;
  planTier: boolean;
  git: boolean;
  cwd: boolean;
  sessionId: boolean;
  tokens: boolean;
  speed: boolean;
  ttft: boolean;
  context: boolean;
  timings: boolean;
  quota: boolean;
  tools: boolean;
  agents: boolean;
  mcp: boolean;
  tasks: boolean;
  cost: boolean;
}

export interface HudThresholdsConfig {
  contextWarnPct: number;
  contextHighPct: number;
  contextCritPct: number;
  quotaWarnPct: number;
  quotaCritPct: number;
}

export interface HudCacheConfig {
  quotaTtlSeconds: number;
  pricingTtlSeconds: number;
  gitTtlSeconds: number;
  mcpTtlSeconds: number;
  sessionRetentionDays: number;
  maxTranscriptReadBytes: number;
}

export interface HudPrivacyConfig {
  showEmail: boolean;
  hideAccountTier: boolean;
}

export interface PricingRateTier {
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
  cacheWritePer1M: number;
}

export interface ModelPricingRate extends PricingRateTier {
  above200k?: PricingRateTier | undefined;
}

export interface HudConfig {
  mode: HudMode;
  language: HudLanguage;
  theme: HudTheme;
  glyphs: HudGlyphMode;
  sections: HudSectionsConfig;
  thresholds: HudThresholdsConfig;
  speedWindowSize: number;
  cache: HudCacheConfig;
  privacy: HudPrivacyConfig;
  customPricing: Record<string, ModelPricingRate>;
  debug: boolean;
}

export const DEFAULT_HUD_CONFIG: HudConfig = {
  mode: 'compact',
  language: 'en',
  theme: 'auto',
  glyphs: 'auto',
  sections: {
    model: true,
    provider: true,
    effort: true,
    planTier: true,
    git: true,
    cwd: true,
    sessionId: false,
    tokens: true,
    speed: true,
    ttft: true,
    context: true,
    timings: true,
    quota: true,
    tools: true,
    agents: true,
    mcp: true,
    tasks: true,
    cost: true,
  },
  thresholds: {
    contextWarnPct: 70,
    contextHighPct: 85,
    contextCritPct: 95,
    quotaWarnPct: 20,
    quotaCritPct: 5,
  },
  speedWindowSize: 5,
  cache: {
    quotaTtlSeconds: 300,
    pricingTtlSeconds: 604800,
    gitTtlSeconds: 3,
    mcpTtlSeconds: 30,
    sessionRetentionDays: 7,
    maxTranscriptReadBytes: 262144,
  },
  privacy: {
    showEmail: false,
    hideAccountTier: false,
  },
  customPricing: {},
  debug: false,
};

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const bounded = Math.min(max, Math.max(min, value));
  return integer ? Math.round(bounded) : bounded;
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function mergeSections(raw: unknown, base: HudSectionsConfig): HudSectionsConfig {
  if (!isPlainObject(raw)) {
    return { ...base };
  }
  return {
    model: pickBool(raw.model, base.model),
    provider: pickBool(raw.provider, base.provider),
    effort: pickBool(raw.effort, base.effort),
    planTier: pickBool(raw.planTier, base.planTier),
    git: pickBool(raw.git, base.git),
    cwd: pickBool(raw.cwd, base.cwd),
    sessionId: pickBool(raw.sessionId, base.sessionId),
    tokens: pickBool(raw.tokens, base.tokens),
    speed: pickBool(raw.speed, base.speed),
    ttft: pickBool(raw.ttft, base.ttft),
    context: pickBool(raw.context, base.context),
    timings: pickBool(raw.timings, base.timings),
    quota: pickBool(raw.quota, base.quota),
    tools: pickBool(raw.tools, base.tools),
    agents: pickBool(raw.agents, base.agents),
    mcp: pickBool(raw.mcp, base.mcp),
    tasks: pickBool(raw.tasks, base.tasks),
    cost: pickBool(raw.cost, base.cost),
  };
}

function mergeThresholds(raw: unknown, base: HudThresholdsConfig): HudThresholdsConfig {
  if (!isPlainObject(raw)) {
    return { ...base };
  }
  const contextWarnPct = clampNumber(raw.contextWarnPct, 1, 98, base.contextWarnPct);
  const contextHighPct = clampNumber(raw.contextHighPct, contextWarnPct, 99, Math.max(contextWarnPct, base.contextHighPct));
  const contextCritPct = clampNumber(raw.contextCritPct, contextHighPct, 100, Math.max(contextHighPct, base.contextCritPct));
  const quotaCritPct = clampNumber(raw.quotaCritPct, 0, 99, base.quotaCritPct);
  const quotaWarnPct = clampNumber(raw.quotaWarnPct, quotaCritPct, 100, Math.max(quotaCritPct, base.quotaWarnPct));
  return { contextWarnPct, contextHighPct, contextCritPct, quotaWarnPct, quotaCritPct };
}

function mergeCache(raw: unknown, base: HudCacheConfig): HudCacheConfig {
  if (!isPlainObject(raw)) {
    return { ...base };
  }
  return {
    quotaTtlSeconds: clampNumber(raw.quotaTtlSeconds, 5, 86400, base.quotaTtlSeconds, true),
    pricingTtlSeconds: clampNumber(raw.pricingTtlSeconds, 300, 31536000, base.pricingTtlSeconds, true),
    gitTtlSeconds: clampNumber(raw.gitTtlSeconds, 0, 600, base.gitTtlSeconds, true),
    mcpTtlSeconds: clampNumber(raw.mcpTtlSeconds, 0, 3600, base.mcpTtlSeconds, true),
    sessionRetentionDays: clampNumber(raw.sessionRetentionDays, 1, 365, base.sessionRetentionDays, true),
    maxTranscriptReadBytes: clampNumber(raw.maxTranscriptReadBytes, 4096, 4194304, base.maxTranscriptReadBytes, true),
  };
}

function parseCustomPricingTier(value: unknown): PricingRateTier | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const inputPer1M = clampNumber(value.inputPer1M, 0, 10000, -1);
  const outputPer1M = clampNumber(value.outputPer1M, 0, 10000, -1);
  if (inputPer1M < 0 || outputPer1M < 0) {
    return null;
  }
  const cacheReadPer1M = clampNumber(value.cacheReadPer1M, 0, 10000, 0);
  const cacheWritePer1M = clampNumber(value.cacheWritePer1M, 0, 10000, 0);
  return { inputPer1M, outputPer1M, cacheReadPer1M, cacheWritePer1M };
}

function mergeCustomPricing(
  raw: unknown,
  base: Record<string, ModelPricingRate>,
): Record<string, ModelPricingRate> {
  const result: Record<string, ModelPricingRate> = { ...base };
  if (!isPlainObject(raw)) {
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    const trimmed = key.trim();
    if (trimmed.length === 0 || trimmed === '__proto__' || trimmed === 'constructor' || trimmed === 'prototype') {
      continue;
    }
    const tier = parseCustomPricingTier(value);
    if (!tier || !isPlainObject(value)) {
      continue;
    }
    const above200k = parseCustomPricingTier(value.above200k) ?? undefined;
    result[trimmed] = above200k ? { ...tier, above200k } : tier;
  }
  return result;
}

export function normalizeHudConfig(raw: unknown, base: HudConfig = DEFAULT_HUD_CONFIG): HudConfig {
  if (!isPlainObject(raw)) {
    return {
      ...base,
      sections: { ...base.sections },
      thresholds: { ...base.thresholds },
      cache: { ...base.cache },
      privacy: { ...base.privacy },
      customPricing: { ...base.customPricing },
    };
  }
  const privacyRaw = isPlainObject(raw.privacy) ? raw.privacy : {};
  return {
    mode: pickEnum(raw.mode, ['compact', 'full', 'minimal'] as const, base.mode),
    language: pickEnum(raw.language, ['en', 'zh'] as const, base.language),
    theme: pickEnum(raw.theme, ['auto', 'dark', 'light', 'mono'] as const, base.theme),
    glyphs: pickEnum(raw.glyphs, ['auto', 'unicode', 'nerd', 'ascii'] as const, base.glyphs),
    sections: mergeSections(raw.sections, base.sections),
    thresholds: mergeThresholds(raw.thresholds, base.thresholds),
    speedWindowSize: clampNumber(raw.speedWindowSize, 1, 50, base.speedWindowSize, true),
    cache: mergeCache(raw.cache, base.cache),
    privacy: {
      showEmail: pickBool(privacyRaw.showEmail, base.privacy.showEmail),
      hideAccountTier: pickBool(privacyRaw.hideAccountTier, base.privacy.hideAccountTier),
    },
    customPricing: mergeCustomPricing(raw.customPricing, base.customPricing),
    debug: pickBool(raw.debug, base.debug),
  };
}
