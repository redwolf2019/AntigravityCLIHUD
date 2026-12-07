import { HudConfig, HudThresholdsConfig } from '../config/schema.js';
import { readQuotaCache } from '../quota/cache.js';
import { normalizeQuotaPayload } from '../quota/normalizer.js';
import { QuotaSummary } from '../quota/types.js';
import { applyTranscriptDeltaCommon } from '../session/store.js';
import { SessionState } from '../session/types.js';
import { GitWorkspaceInfo, NormalizedStatusLineInput } from '../statusline/types.js';
import { TranscriptDelta, TranscriptModelStep } from '../transcript/types.js';
import { computeCostMetrics } from './pricing.js';
import { readPricingCache } from './pricing-cache.js';
import { computeSpeedMetrics, deriveStepDuration, extractExactTtftMs } from './speed.js';
import { computeTimingMetrics, foldToolIntervalsIntoState } from './timing.js';
import {
  AgentToolsView,
  ContextMetricsView,
  ContextPressureLevel,
  HudViewModel,
  TokenMetricsView,
} from './types.js';

function recordModelStepSpeed(state: SessionState, step: TranscriptModelStep, nowMs: number): void {
  const { durationMs, source } = deriveStepDuration(step);
  if (durationMs !== null && step.outputTokens > 0 && state.activeInvocationStartedAtMs === null) {
    const ttft = extractExactTtftMs(
      {
        ttftMs: step.ttftMs,
        firstTokenAtMs: step.firstTokenAtMs,
        requestStartedAtMs: step.createdAtMs,
        requestDurationMs: null,
        generationDurationMs: null,
        toolDurationMs: null,
        currentTool: null,
        mcpCount: null,
        toolCallsCount: null,
        toolErrorsCount: null,
      },
      step,
    );
    state.lastRequestDurationMs = durationMs;
    state.lastRequestSource = source;
    state.cumulativeModelGenDurationMs += durationMs;
    state.speedSamples = state.speedSamples
      .concat({
        timestampMs: step.completedAtMs ?? step.inferredCompletedAtMs ?? step.createdAtMs ?? nowMs,
        outputTokens: step.outputTokens,
        durationMs,
        genDurationMs: ttft !== null && durationMs > ttft ? durationMs - ttft : null,
        ttftMs: ttft,
        source,
      })
      .slice(-50);
  }
}

function updateTaskTimerFromState(
  state: SessionState,
  agentState: NormalizedStatusLineInput['agentState'],
  turnStartMs: number | null,
  nowMs: number,
): void {
  state.lastUpdatedAtMs = nowMs;
  const isNowActive = agentState === 'thinking' || agentState === 'working' || agentState === 'tool_use';
  const wasActive =
    state.lastAgentState === 'thinking' || state.lastAgentState === 'working' || state.lastAgentState === 'tool_use';

  if (isNowActive) {
    state.lastActiveAtMs = nowMs;
    if (state.currentTaskStartedAtMs === null) {
      state.currentTaskStartedAtMs = turnStartMs ?? nowMs;
    }
  } else if (wasActive && agentState === 'idle' && state.currentTaskStartedAtMs !== null) {
    state.lastCompletedTaskDurationMs = Math.max(0, nowMs - state.currentTaskStartedAtMs);
    state.currentTaskStartedAtMs = null;
  }
  state.lastAgentState = agentState;
}

function applyTranscriptDeltaToSession(
  state: SessionState,
  delta: TranscriptDelta,
  parsed: NormalizedStatusLineInput,
  nowMs: number,
): TranscriptModelStep | null {
  const latestStep = applyTranscriptDeltaCommon(state, delta);
  foldToolIntervalsIntoState(state, delta.toolIntervals);
  for (const step of delta.modelSteps) {
    recordModelStepSpeed(state, step, nowMs);
  }
  if (!latestStep && parsed.contextWindow.currentUsage?.hasAnyField) {
    const cu = parsed.contextWindow.currentUsage;
    state.lastTurnTokens = {
      inputTokens: cu.inputTokens,
      outputTokens: cu.outputTokens,
      cacheReadTokens: cu.cacheReadTokens,
      cacheWriteTokens: cu.cacheWriteTokens,
    };
  }
  updateTaskTimerFromState(state, parsed.agentState, delta.lastUserInputAtMs, nowMs);
  return latestStep;
}

function resolveUsedContextTokens(
  parsed: NormalizedStatusLineInput,
  latestStep: TranscriptModelStep | null,
  state: SessionState,
  windowSize: number | null,
): number | null {
  const cu = parsed.contextWindow.currentUsage;
  if (cu && cu.hasAnyField) {
    return (
      (cu.inputTokens ?? 0) +
      (cu.cacheReadTokens ?? 0) +
      (cu.cacheWriteTokens ?? 0) +
      (cu.outputTokens ?? 0)
    );
  }
  if (latestStep) {
    return (
      latestStep.inputTokens +
      latestStep.cacheReadTokens +
      latestStep.cacheWriteTokens +
      latestStep.outputTokens
    );
  }
  if (state.lastTurnTokens.inputTokens !== null) {
    return (
      (state.lastTurnTokens.inputTokens ?? 0) +
      (state.lastTurnTokens.cacheReadTokens ?? 0) +
      (state.lastTurnTokens.cacheWriteTokens ?? 0) +
      (state.lastTurnTokens.outputTokens ?? 0)
    );
  }
  if (parsed.contextWindow.usedPercentage !== null && windowSize !== null && windowSize > 0) {
    return Math.round((parsed.contextWindow.usedPercentage / 100) * windowSize);
  }
  return null;
}

function computeContextMetrics(
  parsed: NormalizedStatusLineInput,
  latestStep: TranscriptModelStep | null,
  state: SessionState,
  thresholds: HudThresholdsConfig,
): ContextMetricsView {
  const windowSize = parsed.contextWindow.contextWindowSize;
  const usedTokens = resolveUsedContextTokens(parsed, latestStep, state, windowSize);
  const fallbackPct =
    parsed.contextWindow.usedPercentage ??
    (parsed.contextWindow.remainingPercentage !== null
      ? Math.min(100, Math.max(0, 100 - parsed.contextWindow.remainingPercentage))
      : null);
  const usedPercentage =
    usedTokens !== null && windowSize !== null && windowSize > 0
      ? Math.min(100, Math.max(0, (usedTokens / windowSize) * 100))
      : fallbackPct;
  const remainingTokens =
    windowSize !== null && usedTokens !== null ? Math.max(0, windowSize - usedTokens) : null;

  const cu = parsed.contextWindow.currentUsage;
  const turnIn = cu?.inputTokens ?? state.lastTurnTokens.inputTokens;
  const turnRead = cu?.cacheReadTokens ?? state.lastTurnTokens.cacheReadTokens;
  const turnWrite = cu?.cacheWriteTokens ?? state.lastTurnTokens.cacheWriteTokens ?? 0;
  let cacheHitRatioPct: number | null = null;
  if (turnRead !== null && turnIn !== null) {
    const denom = turnIn + turnRead + turnWrite;
    cacheHitRatioPct = denom > 0 ? Math.min(100, (turnRead / denom) * 100) : 0;
  }

  const pct = usedPercentage ?? 0;
  const pressureLevel: ContextPressureLevel =
    pct >= thresholds.contextCritPct
      ? 'critical'
      : pct >= thresholds.contextHighPct
        ? 'high'
        : pct >= thresholds.contextWarnPct
          ? 'warn'
          : 'normal';

  const exceeds200k =
    parsed.exceeds200kTokens === true || (usedTokens !== null && usedTokens > 200_000);
  return { windowSize, usedTokens, remainingTokens, usedPercentage, cacheHitRatioPct, pressureLevel, exceeds200k };
}

function buildTokenMetricsView(options: {
  parsed: NormalizedStatusLineInput;
  state: SessionState;
  latestStep: TranscriptModelStep | null;
  speedWindowSize: number;
}): TokenMetricsView {
  const { parsed, state, latestStep } = options;
  const cu = parsed.contextWindow.currentUsage;
  const turnInputTokens = cu?.inputTokens ?? state.lastTurnTokens.inputTokens;
  const turnOutputTokens = cu?.outputTokens ?? state.lastTurnTokens.outputTokens;
  const turnCacheReadTokens = cu?.cacheReadTokens ?? state.lastTurnTokens.cacheReadTokens;
  const turnCacheWriteTokens = cu?.cacheWriteTokens ?? state.lastTurnTokens.cacheWriteTokens;

  const nativeIn = parsed.contextWindow.totalInputTokens;
  const nativeOut = parsed.contextWindow.totalOutputTokens;
  const transcriptSum =
    state.transcriptTotals.inputTokens +
    state.transcriptTotals.outputTokens +
    state.transcriptTotals.cacheReadTokens +
    state.transcriptTotals.cacheWriteTokens;
  const sessionTotalTokens =
    nativeIn !== null || nativeOut !== null
      ? (nativeIn ?? 0) + (nativeOut ?? 0)
      : state.transcriptTotals.modelStepCount > 0
        ? transcriptSum
        : null;

  const fallbackStep = latestStep ? deriveStepDuration(latestStep) : { durationMs: null, source: 'none' as const };
  const speed = computeSpeedMetrics({
    samples: state.speedSamples,
    windowSize: options.speedWindowSize,
    turnOutputTokens,
    turnStartedAtMs: state.lastUserInputAtMs,
    extensions: parsed.extensions,
    latestStep,
    fallbackDurationMs: fallbackStep.durationMs ?? state.lastRequestDurationMs,
    fallbackSource: fallbackStep.durationMs !== null ? fallbackStep.source : state.lastRequestSource,
  });

  return {
    turnInputTokens,
    turnOutputTokens,
    turnCacheReadTokens,
    turnCacheWriteTokens,
    sessionTotalTokens,
    rollingWindowSize: options.speedWindowSize,
    ...speed,
  };
}

function resolveQuotaSummary(
  parsed: NormalizedStatusLineInput,
  config: HudConfig,
  cacheDir: string,
  nowMs: number,
): QuotaSummary {
  const nativeQuota = normalizeQuotaPayload({
    raw: parsed.quotaRaw,
    source: 'native',
    updatedAtMs: nowMs,
    provider: parsed.provider,
    nowMs,
    thresholds: config.thresholds,
  });
  if (nativeQuota.buckets.length > 0) {
    return nativeQuota;
  }
  const cachedRecord = readQuotaCache(cacheDir, config.cache.quotaTtlSeconds, nowMs);
  return normalizeQuotaPayload({
    raw: cachedRecord?.raw ?? null,
    source: cachedRecord ? 'cache' : 'none',
    updatedAtMs: cachedRecord?.updatedAtMs ?? null,
    provider: parsed.provider,
    nowMs,
    thresholds: config.thresholds,
  });
}

function buildActivityView(
  parsed: NormalizedStatusLineInput,
  state: SessionState,
  mcpServerCount: number,
): AgentToolsView {
  const toolCalls = Math.max(
    parsed.extensions.toolCallsCount ?? 0,
    state.transcriptTotals.toolCalls,
    state.hookToolCalls,
  );
  const toolFailures = Math.max(
    parsed.extensions.toolErrorsCount ?? 0,
    state.transcriptTotals.toolErrors,
    state.hookToolErrors,
  );
  const runningSubagentCount = parsed.subagents.filter(
    (s) => s.status.toLowerCase() === 'running' || s.status.toLowerCase() === 'working',
  ).length;
  return {
    state: parsed.agentState,
    toolConfirmationPending: parsed.toolConfirmationPending,
    pendingInputCount: Math.max(0, Math.round(parsed.pendingInputCount ?? 0)),
    artifactCount: Math.max(0, Math.round(parsed.artifactCount ?? 0)),
    subagentCount: parsed.subagents.length > 0 ? parsed.subagents.length : state.transcriptTotals.subagentInvocations,
    runningSubagentCount,
    subagents: parsed.subagents,
    toolCalls,
    toolSuccesses: Math.max(0, toolCalls - toolFailures),
    toolFailures,
    currentTool: parsed.extensions.currentTool ?? state.lastToolName,
    mcpServerCount,
    backgroundTaskCount: parsed.taskCount ?? 0,
  };
}

function computeCostForView(
  parsed: NormalizedStatusLineInput,
  state: SessionState,
  tokens: TokenMetricsView,
  context: ContextMetricsView,
  config: HudConfig,
  cacheDir: string,
  nowMs: number,
) {
  const hasTranscript = state.transcriptTotals.modelStepCount > 0;
  const pricingCache = readPricingCache(cacheDir, config.cache.pricingTtlSeconds, nowMs);
  return computeCostMetrics({
    nativeCost: parsed.cost,
    modelId: parsed.modelId,
    modelDisplayName: parsed.modelDisplayName,
    planTier: parsed.planTier,
    customPricing: config.customPricing,
    pricingCache,
    modelBuckets: hasTranscript ? state.transcriptTotals.byModel : undefined,
    turnExceeds200k: context.exceeds200k,
    turnInputTokens: tokens.turnInputTokens ?? 0,
    turnOutputTokens: tokens.turnOutputTokens ?? 0,
    turnCacheReadTokens: tokens.turnCacheReadTokens ?? 0,
    turnCacheWriteTokens: tokens.turnCacheWriteTokens ?? 0,
    sessionInputTokens: hasTranscript ? state.transcriptTotals.inputTokens : (parsed.contextWindow.totalInputTokens ?? 0),
    sessionOutputTokens: hasTranscript ? state.transcriptTotals.outputTokens : (parsed.contextWindow.totalOutputTokens ?? 0),
    sessionCacheReadTokens: hasTranscript ? state.transcriptTotals.cacheReadTokens : 0,
    sessionCacheWriteTokens: hasTranscript ? state.transcriptTotals.cacheWriteTokens : 0,
  });
}

export function buildHudViewModel(options: {
  parsed: NormalizedStatusLineInput;
  delta: TranscriptDelta;
  state: SessionState;
  git: GitWorkspaceInfo;
  mcpServerCount: number;
  config: HudConfig;
  cacheDir: string;
  nowMs: number;
  env?: NodeJS.ProcessEnv | undefined;
}): HudViewModel {
  const { parsed, delta, state, config, cacheDir, nowMs } = options;
  const latestStep = applyTranscriptDeltaToSession(state, delta, parsed, nowMs);
  const tokens = buildTokenMetricsView({
    parsed,
    state,
    latestStep,
    speedWindowSize: config.speedWindowSize,
  });
  const env = options.env ?? process.env;
  const hideEnv = (env.AGY_CLI_HIDE_ACCOUNT_INFO ?? '').trim().toLowerCase();
  const hideAccount = config.privacy.hideAccountTier || hideEnv === 'true' || hideEnv === '1';

  const context = computeContextMetrics(parsed, latestStep, state, config.thresholds);
  return {
    validInput: parsed.valid,
    parseError: parsed.parseError,
    cliVersion: parsed.cliVersion,
    sessionId: config.sections.sessionId ? parsed.sessionId : null,
    conversationTitle: parsed.conversationTitle,
    agentName: parsed.agentName,
    vimMode: parsed.vimMode,
    provider: parsed.provider,
    modelDisplayName: parsed.modelDisplayName,
    effort: parsed.effort,
    planTier: hideAccount ? null : parsed.planTier,
    email: !hideAccount && config.privacy.showEmail ? parsed.email : null,
    cwd: parsed.cwd,
    git: options.git,
    cycleMode: parsed.cycleMode,
    sandboxEnabled: parsed.sandboxEnabled,
    terminalWidth: parsed.terminalWidth,
    tokens,
    context,
    timings: computeTimingMetrics({ state, agentState: parsed.agentState, extensions: parsed.extensions, nowMs }),
    quota: resolveQuotaSummary(parsed, config, cacheDir, nowMs),
    cost: computeCostForView(parsed, state, tokens, context, config, cacheDir, nowMs),
    activity: buildActivityView(parsed, state, options.mcpServerCount),
  };
}
