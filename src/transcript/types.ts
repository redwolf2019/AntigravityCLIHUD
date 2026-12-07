export interface ToolTimeInterval {
  startMs: number;
  endMs: number;
}

export interface TranscriptModelStep {
  stepIndex: number | null;
  createdAtMs: number | null;
  completedAtMs: number | null;
  inferredCompletedAtMs: number | null;
  durationMs: number | null;
  firstTokenAtMs: number | null;
  ttftMs: number | null;
  model: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  toolNames: string[];
  subagentInvocations: number;
  errored: boolean;
}

export interface TranscriptDelta {
  reset: boolean;
  nextOffset: number;
  bytesRead: number;
  truncated: boolean;
  sessionStartedAtMs: number | null;
  lastUserInputAtMs: number | null;
  modelSteps: TranscriptModelStep[];
  toolResultCount: number;
  toolResultErrors: number;
  toolIntervals: ToolTimeInterval[];
  lastEventAtMs: number | null;
}
