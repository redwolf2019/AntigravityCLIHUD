import { HudThresholdsConfig, isPlainObject } from '../config/schema.js';
import { ProviderName } from '../statusline/types.js';
import {
  NormalizedQuotaBucket,
  QuotaAlertLevel,
  QuotaProviderFamily,
  QuotaSummary,
  QuotaWindowKind,
} from './types.js';

function numField(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

function strField(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function boolField(obj: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) {
    if (obj[key] === true) {
      return true;
    }
  }
  return false;
}

function classifyProviderFamily(id: string, groupName: string | null): QuotaProviderFamily {
  const text = `${id} ${groupName ?? ''}`.toLowerCase();
  if (text.includes('3p') || (text.includes('claude') && text.includes('gpt'))) {
    return 'claude_gpt';
  }
  if (text.includes('claude') || text.includes('anthropic')) {
    return 'anthropic';
  }
  if (text.includes('openai') || text.includes('gpt')) {
    return 'openai';
  }
  if (text.includes('gemini') || text.includes('google') || text.includes('orchestrator')) {
    return 'google';
  }
  return 'other';
}

function classifyWindow(id: string, rawWindow: string | null, name: string | null): {
  kind: QuotaWindowKind;
  label: string;
} {
  const combined = `${rawWindow ?? ''} ${id} ${name ?? ''}`.toLowerCase();
  if (combined.includes('5h') || combined.includes('five hour') || combined.includes('5-hour')) {
    return { kind: '5h', label: '5h' };
  }
  if (combined.includes('week')) {
    return { kind: 'weekly', label: 'Weekly' };
  }
  if (combined.includes('day') || combined.includes('daily') || combined.includes('24h')) {
    return { kind: 'daily', label: 'Daily' };
  }
  if (combined.includes('month')) {
    return { kind: 'monthly', label: 'Monthly' };
  }
  return { kind: 'other', label: rawWindow ?? id };
}

function computeRemainingPct(obj: Record<string, unknown>): {
  remainingPct: number | null;
  remainingAmount: number | null;
  limitAmount: number | null;
} {
  const frac = numField(obj, 'remaining_fraction', 'remainingFraction');
  const pct = numField(obj, 'remaining_percentage', 'remainingPercentage', 'remainingPct');
  const remAmt = numField(obj, 'remaining_amount', 'remainingAmount');
  const limitAmt = numField(obj, 'limit', 'max_amount', 'maxAmount', 'total_amount', 'totalAmount');

  if (frac !== null) {
    return {
      remainingPct: Math.max(0, Math.min(100, frac * 100)),
      remainingAmount: remAmt,
      limitAmount: limitAmt,
    };
  }
  if (pct !== null) {
    return {
      remainingPct: Math.max(0, Math.min(100, pct)),
      remainingAmount: remAmt,
      limitAmount: limitAmt,
    };
  }
  if (remAmt !== null && limitAmt !== null && limitAmt > 0) {
    return {
      remainingPct: Math.max(0, Math.min(100, (remAmt / limitAmt) * 100)),
      remainingAmount: remAmt,
      limitAmount: limitAmt,
    };
  }
  return { remainingPct: null, remainingAmount: remAmt, limitAmount: limitAmt };
}

function computeAlertLevel(
  disabled: boolean,
  exhausted: boolean,
  remainingPct: number | null,
  thresholds: HudThresholdsConfig,
): QuotaAlertLevel {
  if (disabled) {
    return 'disabled';
  }
  if (exhausted || (remainingPct !== null && remainingPct <= 0)) {
    return 'exhausted';
  }
  if (remainingPct === null) {
    return 'ok';
  }
  if (remainingPct <= thresholds.quotaCritPct) {
    return 'critical';
  }
  if (remainingPct <= thresholds.quotaWarnPct) {
    return 'warn';
  }
  return 'ok';
}

function normalizeBucketObject(
  id: string,
  obj: Record<string, unknown>,
  groupName: string | null,
  nowMs: number,
  thresholds: HudThresholdsConfig,
): NormalizedQuotaBucket {
  const name = strField(obj, 'name', 'displayName', 'display_name', 'label');
  const win = classifyWindow(id, strField(obj, 'window', 'period'), name);
  const { remainingPct, remainingAmount, limitAmount } = computeRemainingPct(obj);
  const resetTimeIso = strField(obj, 'reset_time', 'resetTime', 'resets_at', 'resetsAt');
  const staticResetSec = numField(obj, 'reset_in_seconds', 'resetInSeconds');
  const parsedResetMs = resetTimeIso ? Date.parse(resetTimeIso) : Number.NaN;
  const resetInSeconds = Number.isFinite(parsedResetMs)
    ? Math.max(0, Math.round((parsedResetMs - nowMs) / 1000))
    : staticResetSec !== null
      ? Math.max(0, Math.round(staticResetSec))
      : null;

  const disabled = boolField(obj, 'disabled', 'is_disabled', 'isDisabled');
  const exhausted =
    !disabled &&
    (boolField(obj, 'exhausted', 'is_exhausted', 'isExhausted') ||
      (remainingPct !== null && remainingPct <= 0) ||
      (remainingAmount !== null && remainingAmount <= 0));

  return {
    id,
    label: name ?? id,
    groupName,
    providerFamily: classifyProviderFamily(id, groupName),
    windowKind: win.kind,
    windowLabel: win.label,
    remainingPct,
    remainingAmount,
    limitAmount,
    resetTimeIso: Number.isFinite(parsedResetMs) ? new Date(parsedResetMs).toISOString() : resetTimeIso,
    resetInSeconds,
    disabled,
    exhausted,
    alertLevel: computeAlertLevel(disabled, exhausted, remainingPct, thresholds),
  };
}

function unwrapQuotaContainer(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    return raw;
  }
  if (isPlainObject(raw.command) && isPlainObject(raw.command.data)) {
    return raw.command.data;
  }
  if (isPlainObject(raw.response)) {
    return raw.response;
  }
  if (isPlainObject(raw.data) && Array.isArray(raw.data.groups)) {
    return raw.data;
  }
  return raw;
}

function collectRawBuckets(
  raw: unknown,
  nowMs: number,
  thresholds: HudThresholdsConfig,
): NormalizedQuotaBucket[] {
  const root = unwrapQuotaContainer(raw);
  const buckets: NormalizedQuotaBucket[] = [];

  if (Array.isArray(root)) {
    for (let idx = 0; idx < root.length; idx += 1) {
      const item = root[idx];
      if (isPlainObject(item)) {
        const id = strField(item, 'id', 'bucket_id', 'bucketId', 'name') ?? `bucket-${idx}`;
        buckets.push(normalizeBucketObject(id, item, strField(item, 'group', 'groupName'), nowMs, thresholds));
      }
    }
    return buckets;
  }

  if (!isPlainObject(root)) {
    return buckets;
  }

  if (Array.isArray(root.groups)) {
    for (const group of root.groups) {
      if (!isPlainObject(group) || !Array.isArray(group.buckets)) {
        continue;
      }
      const groupName = strField(group, 'name', 'displayName', 'display_name');
      for (let idx = 0; idx < group.buckets.length; idx += 1) {
        const item = group.buckets[idx];
        if (!isPlainObject(item)) {
          continue;
        }
        const id = strField(item, 'id', 'bucket_id', 'name') ?? `${groupName ?? 'group'}-${idx}`;
        buckets.push(normalizeBucketObject(id, item, groupName, nowMs, thresholds));
      }
    }
    return buckets;
  }

  for (const [key, val] of Object.entries(root)) {
    if (isPlainObject(val)) {
      buckets.push(normalizeBucketObject(key, val, strField(val, 'group', 'groupName'), nowMs, thresholds));
    }
  }
  return buckets;
}

const ALERT_RANK: Record<QuotaAlertLevel, number> = {
  ok: 0,
  disabled: 1,
  warn: 2,
  critical: 3,
  exhausted: 4,
};

function matchesProvider(family: QuotaProviderFamily, provider: ProviderName): boolean {
  if (provider === 'Google') {
    return family === 'google';
  }
  if (provider === 'Anthropic') {
    return family === 'anthropic' || family === 'claude_gpt';
  }
  if (provider === 'OpenAI') {
    return family === 'openai' || family === 'claude_gpt';
  }
  return false;
}

function selectCurrentBucket(
  buckets: NormalizedQuotaBucket[],
  provider: ProviderName,
): NormalizedQuotaBucket | null {
  const candidates = buckets.filter((b) => matchesProvider(b.providerFamily, provider) && !b.disabled);
  const pool = candidates.length > 0 ? candidates : buckets.filter((b) => !b.disabled);
  if (pool.length === 0) {
    return buckets[0] ?? null;
  }
  const fiveHour = pool.find((b) => b.windowKind === '5h');
  if (fiveHour) {
    return fiveHour;
  }
  return pool.slice().sort((a, b) => (a.remainingPct ?? 100) - (b.remainingPct ?? 100))[0] ?? null;
}

const WINDOW_ORDER: Record<QuotaWindowKind, number> = {
  '5h': 0,
  daily: 1,
  weekly: 2,
  monthly: 3,
  other: 4,
};

function sortBuckets(buckets: NormalizedQuotaBucket[], provider: ProviderName): NormalizedQuotaBucket[] {
  return buckets.slice().sort((a, b) => {
    const aMatch = matchesProvider(a.providerFamily, provider) ? 0 : 1;
    const bMatch = matchesProvider(b.providerFamily, provider) ? 0 : 1;
    if (aMatch !== bMatch) {
      return aMatch - bMatch;
    }
    if (a.providerFamily !== b.providerFamily) {
      return a.providerFamily.localeCompare(b.providerFamily);
    }
    return WINDOW_ORDER[a.windowKind] - WINDOW_ORDER[b.windowKind];
  });
}

export function normalizeQuotaPayload(options: {
  raw: unknown;
  source: 'native' | 'cache' | 'none';
  updatedAtMs: number | null;
  provider: ProviderName;
  nowMs: number;
  thresholds: HudThresholdsConfig;
}): QuotaSummary {
  const rawBuckets = collectRawBuckets(options.raw, options.nowMs, options.thresholds);
  if (rawBuckets.length === 0) {
    return {
      source: 'none',
      updatedAtMs: null,
      buckets: [],
      currentModelBucket: null,
      highestAlert: 'ok',
    };
  }
  const buckets = sortBuckets(rawBuckets, options.provider);
  let highestAlert: QuotaAlertLevel = 'ok';
  for (const bucket of buckets) {
    if (ALERT_RANK[bucket.alertLevel] > ALERT_RANK[highestAlert]) {
      highestAlert = bucket.alertLevel;
    }
  }
  return {
    source: options.source,
    updatedAtMs: options.updatedAtMs,
    buckets,
    currentModelBucket: selectCurrentBucket(buckets, options.provider),
    highestAlert,
  };
}
