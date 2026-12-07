import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSpeedMetrics, deriveStepDuration } from '../src/metrics/speed.js';
import { SpeedSample } from '../src/session/types.js';
import { TimingExtensionInput } from '../src/statusline/types.js';
import { TranscriptModelStep } from '../src/transcript/types.js';

const NO_EXT: TimingExtensionInput = {
  ttftMs: null,
  firstTokenAtMs: null,
  requestStartedAtMs: null,
  requestDurationMs: null,
  generationDurationMs: null,
  toolDurationMs: null,
  currentTool: null,
  mcpCount: null,
  toolCallsCount: null,
  toolErrorsCount: null,
};

function makeStep(overrides: Partial<TranscriptModelStep>): TranscriptModelStep {
  return {
    stepIndex: 1,
    createdAtMs: 10000,
    completedAtMs: null,
    inferredCompletedAtMs: null,
    durationMs: null,
    firstTokenAtMs: null,
    ttftMs: null,
    model: 'gemini',
    inputTokens: 100,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 200,
    thinkingTokens: 0,
    toolNames: [],
    subagentInvocations: 0,
    errored: false,
    ...overrides,
  };
}

function testExactGenVsEffThroughput(): void {
  const step = makeStep({ durationMs: 2500, ttftMs: 500, outputTokens: 200 });
  const samples: SpeedSample[] = [
    { timestampMs: 1000, outputTokens: 100, durationMs: 2000, genDurationMs: 1500, ttftMs: 500, source: 'exact_stream' },
    { timestampMs: 5000, outputTokens: 200, durationMs: 2500, genDurationMs: 2000, ttftMs: 500, source: 'exact_stream' },
  ];
  const res = computeSpeedMetrics({
    samples,
    windowSize: 2,
    turnOutputTokens: 200,
    turnStartedAtMs: 4000,
    extensions: { ...NO_EXT, ttftMs: 500, requestDurationMs: 2500 },
    latestStep: step,
    fallbackDurationMs: null,
    fallbackSource: 'none',
  });
  assert.equal(res.ttftMs, 500);
  assert.equal(res.generationSpeedTokPerSec, 100);
  assert.equal(res.effectiveThroughputTokPerSec, 80);
  assert.equal(res.headlineSpeedKind, 'gen');
  assert.equal(res.turnAvgSpeedTokPerSec, 80);
  assert.ok(Math.abs((res.rollingAvgSpeedTokPerSec ?? 0) - 66.6667) < 0.01);
}

function testMissingTtftFallback(): void {
  const samples: SpeedSample[] = [
    { timestampMs: 1000, outputTokens: 300, durationMs: 3000, genDurationMs: null, ttftMs: null, source: 'hook_ms' },
    { timestampMs: 20000, outputTokens: 500, durationMs: 5000, genDurationMs: null, ttftMs: null, source: 'hook_ms' },
  ];
  const res = computeSpeedMetrics({
    samples,
    windowSize: 5,
    turnOutputTokens: 500,
    turnStartedAtMs: 15000,
    extensions: NO_EXT,
    latestStep: null,
    fallbackDurationMs: 5000,
    fallbackSource: 'hook_ms',
  });
  assert.equal(res.ttftMs, null);
  assert.equal(res.generationSpeedTokPerSec, null);
  assert.equal(res.effectiveThroughputTokPerSec, 100);
  assert.equal(res.headlineSpeedKind, 'eff');
  assert.equal(res.sessionAvgActiveTokPerSec, 100);
}

function testQuantizedAndInvalidDurations(): void {
  assert.equal(deriveStepDuration(makeStep({ createdAtMs: 10000, completedAtMs: 10000 })).durationMs, null);
  assert.deepEqual(deriveStepDuration(makeStep({ createdAtMs: 10000, inferredCompletedAtMs: 12000 })), {
    durationMs: 2000,
    source: 'transcript_sec',
  });
  const invalid = computeSpeedMetrics({
    samples: [],
    windowSize: 5,
    turnOutputTokens: Number.NaN,
    turnStartedAtMs: null,
    extensions: NO_EXT,
    latestStep: null,
    fallbackDurationMs: -10,
    fallbackSource: 'none',
  });
  assert.equal(invalid.headlineSpeedTokPerSec, null);
  assert.equal(invalid.headlineSpeedKind, 'none');
}

describe('token speed, throughput, and TTFT honesty', () => {
  it('separates exact generation speed (with TTFT) from effective throughput', testExactGenVsEffThroughput);
  it('reports null TTFT and null generation speed when TTFT is unavailable', testMissingTtftFallback);
  it('rejects whole-second transcript spans below 1000ms and non-finite inputs', testQuantizedAndInvalidDurations);
});
