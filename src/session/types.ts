import { ToolTimeInterval } from '../transcript/types.js';

export type SpeedPrecisionSource = 'exact_stream' | 'hook_ms' | 'native_ms' | 'transcript_sec' | 'none';

export interface SpeedSample {
  timestampMs: number;
  outputTokens: number;
  durationMs: number;
  genDurationMs: number | null;
  ttftMs: number | null;
  source: SpeedPrecisionSource;
}

export interface TurnTokenSnapshot {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}

export interface ModelTokenBucket {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  over200kInputTokens: number;
  over200kOutputTokens: number;
  over200kCacheReadTokens: number;
  over200kCacheWriteTokens: number;
}

export interface TranscriptTotalsState {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  modelStepCount: number;
  toolCalls: number;
  toolErrors: number;
  subagentInvocations: number;
  byModel: Record<string, ModelTokenBucket>;
}

export interface SessionState {
  version: 1;
  sessionId: string;
  firstSeenAtMs: number;
  sessionStartedAtMs: number | null;
  lastUpdatedAtMs: number;
  lastActiveAtMs: number;
  currentTaskStartedAtMs: number | null;
  lastCompletedTaskDurationMs: number | null;
  lastUserInputAtMs: number | null;
  lastTranscriptEventAtMs: number | null;
  activeInvocationStartedAtMs: number | null;
  activeInvocationBaseOutputTokens: number;
  activeInvocationToolStartIdx: number;
  lastRequestDurationMs: number | null;
  lastRequestSource: SpeedPrecisionSource;
  cumulativeModelGenDurationMs: number;
  archivedToolDurationMs: number;
  mergedToolIntervals: ToolTimeInterval[];
  transcriptByteOffset: number;
  transcriptTotals: TranscriptTotalsState;
  lastTurnTokens: TurnTokenSnapshot;
  speedSamples: SpeedSample[];
  seenHookToolIds: string[];
  hookToolCalls: number;
  hookToolErrors: number;
  lastToolName: string | null;
  lastAgentState: string | null;
}
