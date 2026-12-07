import { SpeedPrecisionSource, SpeedSample } from '../session/types.js';
import { TimingExtensionInput } from '../statusline/types.js';
import { TranscriptModelStep } from '../transcript/types.js';
import { SpeedHeadlineKind } from './types.js';

export interface SpeedComputation {
  ttftMs: number | null;
  generationSpeedTokPerSec: number | null;
  effectiveThroughputTokPerSec: number | null;
  turnAvgSpeedTokPerSec: number | null;
  rollingAvgSpeedTokPerSec: number | null;
  rollingSampleCount: number;
  sessionAvgActiveTokPerSec: number | null;
  headlineSpeedTokPerSec: number | null;
  headlineSpeedKind: SpeedHeadlineKind;
  speedSource: SpeedPrecisionSource;
  lastStepDurationMs: number | null;
}

export function extractExactTtftMs(
  extensions: TimingExtensionInput,
  latestStep: TranscriptModelStep | null,
): number | null {
  if (extensions.ttftMs !== null && Number.isFinite(extensions.ttftMs) && extensions.ttftMs >= 0) {
    return extensions.ttftMs;
  }
  if (
    extensions.firstTokenAtMs !== null &&
    extensions.requestStartedAtMs !== null &&
    extensions.firstTokenAtMs >= extensions.requestStartedAtMs
  ) {
    return extensions.firstTokenAtMs - extensions.requestStartedAtMs;
  }
  if (latestStep?.ttftMs !== null && latestStep?.ttftMs !== undefined && latestStep.ttftMs >= 0) {
    return latestStep.ttftMs;
  }
  if (
    latestStep?.firstTokenAtMs !== null &&
    latestStep?.firstTokenAtMs !== undefined &&
    latestStep.createdAtMs !== null &&
    latestStep.firstTokenAtMs >= latestStep.createdAtMs
  ) {
    return latestStep.firstTokenAtMs - latestStep.createdAtMs;
  }
  return null;
}

export function deriveStepDuration(step: TranscriptModelStep): {
  durationMs: number | null;
  source: SpeedPrecisionSource;
} {
  if (step.durationMs !== null && step.durationMs > 0) {
    const exactTtft =
      step.ttftMs !== null || (step.firstTokenAtMs !== null && step.createdAtMs !== null);
    return { durationMs: step.durationMs, source: exactTtft ? 'exact_stream' : 'native_ms' };
  }
  const endMs = step.completedAtMs ?? step.inferredCompletedAtMs;
  if (endMs !== null && step.createdAtMs !== null && endMs > step.createdAtMs) {
    const span = endMs - step.createdAtMs;
    if (span >= 1000) {
      return { durationMs: span, source: 'transcript_sec' };
    }
  }
  return { durationMs: null, source: 'none' };
}

function calcRate(tokens: number, durationMs: number | null): number | null {
  if (!Number.isFinite(tokens) || tokens <= 0 || durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return null;
  }
  return (tokens * 1000) / durationMs;
}

function averageSampleSpeed(samples: SpeedSample[]): number | null {
  let totalTok = 0;
  let totalMs = 0;
  for (const s of samples) {
    if (s.outputTokens > 0 && s.durationMs > 0) {
      totalTok += s.outputTokens;
      totalMs += s.durationMs;
    }
  }
  return calcRate(totalTok, totalMs > 0 ? totalMs : null);
}

function resolveSpeedSource(
  ttftMs: number | null,
  extensions: TimingExtensionInput,
  lastSample: SpeedSample | null,
  fallbackSource: SpeedPrecisionSource,
): SpeedPrecisionSource {
  if (ttftMs !== null) {
    return 'exact_stream';
  }
  if (extensions.generationDurationMs !== null || extensions.requestDurationMs !== null) {
    return 'native_ms';
  }
  return lastSample?.source ?? fallbackSource;
}

export function computeSpeedMetrics(options: {
  samples: SpeedSample[];
  windowSize: number;
  turnOutputTokens: number | null;
  turnStartedAtMs: number | null;
  extensions: TimingExtensionInput;
  latestStep: TranscriptModelStep | null;
  fallbackDurationMs: number | null;
  fallbackSource: SpeedPrecisionSource;
}): SpeedComputation {
  const { samples, windowSize, turnOutputTokens, extensions, latestStep } = options;
  const lastSample = samples[samples.length - 1] ?? null;
  const ttftMs = extractExactTtftMs(extensions, latestStep) ?? lastSample?.ttftMs ?? null;
  const durationMs =
    extensions.generationDurationMs ??
    extensions.requestDurationMs ??
    lastSample?.durationMs ??
    options.fallbackDurationMs;
  const speedSource = resolveSpeedSource(ttftMs, extensions, lastSample, options.fallbackSource);
  const activeOut = turnOutputTokens ?? lastSample?.outputTokens ?? 0;
  const explicitGenMs =
    extensions.generationDurationMs ??
    lastSample?.genDurationMs ??
    (ttftMs !== null && durationMs !== null && durationMs > ttftMs ? durationMs - ttftMs : null);
  const generationSpeedTokPerSec = ttftMs !== null ? calcRate(activeOut, explicitGenMs) : null;
  const effectiveThroughputTokPerSec = calcRate(activeOut, durationMs);
  const recentWindow = samples.slice(-Math.max(1, windowSize));
  const turnSamples =
    options.turnStartedAtMs !== null
      ? samples.filter((s) => s.timestampMs >= options.turnStartedAtMs!)
      : [];
  const headlineSpeedTokPerSec = generationSpeedTokPerSec ?? effectiveThroughputTokPerSec;
  const headlineSpeedKind: SpeedHeadlineKind =
    generationSpeedTokPerSec !== null ? 'gen' : effectiveThroughputTokPerSec !== null ? 'eff' : 'none';

  return {
    ttftMs,
    generationSpeedTokPerSec,
    effectiveThroughputTokPerSec,
    turnAvgSpeedTokPerSec: turnSamples.length > 0 ? averageSampleSpeed(turnSamples) : effectiveThroughputTokPerSec,
    rollingAvgSpeedTokPerSec: averageSampleSpeed(recentWindow),
    rollingSampleCount: recentWindow.length,
    sessionAvgActiveTokPerSec: averageSampleSpeed(samples),
    headlineSpeedTokPerSec,
    headlineSpeedKind,
    speedSource,
    lastStepDurationMs: durationMs,
  };
}
