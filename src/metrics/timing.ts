import { SessionState } from '../session/types.js';
import { NormalizedAgentState, TimingExtensionInput } from '../statusline/types.js';
import { ToolTimeInterval } from '../transcript/types.js';
import { TimingMetricsView } from './types.js';

export function mergeToolIntervals(
  existing: ToolTimeInterval[],
  incoming: ToolTimeInterval[],
): ToolTimeInterval[] {
  const combined = existing
    .concat(incoming)
    .filter((iv) => Number.isFinite(iv.startMs) && Number.isFinite(iv.endMs) && iv.endMs >= iv.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  const merged: ToolTimeInterval[] = [];
  for (const current of combined) {
    const prev = merged[merged.length - 1];
    if (!prev || current.startMs > prev.endMs) {
      merged.push({ startMs: current.startMs, endMs: current.endMs });
    } else if (current.endMs > prev.endMs) {
      prev.endMs = current.endMs;
    }
  }
  return merged;
}

export function sumIntervalsMs(intervals: ToolTimeInterval[]): number {
  let total = 0;
  for (const iv of intervals) {
    if (iv.endMs >= iv.startMs) {
      total += iv.endMs - iv.startMs;
    }
  }
  return total;
}

const MAX_RETAINED_TOOL_INTERVALS = 200;

export function foldToolIntervalsIntoState(state: SessionState, incoming: ToolTimeInterval[]): void {
  if (incoming.length === 0) {
    return;
  }
  const merged = mergeToolIntervals(state.mergedToolIntervals, incoming);
  if (merged.length > MAX_RETAINED_TOOL_INTERVALS) {
    const overflow = merged.length - MAX_RETAINED_TOOL_INTERVALS;
    state.archivedToolDurationMs += sumIntervalsMs(merged.slice(0, overflow));
    state.mergedToolIntervals = merged.slice(overflow);
  } else {
    state.mergedToolIntervals = merged;
  }
}

export function totalToolDurationMs(state: SessionState): number {
  return state.archivedToolDurationMs + sumIntervalsMs(state.mergedToolIntervals);
}

function resolveTaskDurationMs(
  state: SessionState,
  agentState: NormalizedAgentState,
  nowMs: number,
): number | null {
  if (state.currentTaskStartedAtMs !== null) {
    return Math.max(0, nowMs - state.currentTaskStartedAtMs);
  }
  if (state.lastCompletedTaskDurationMs !== null) {
    return state.lastCompletedTaskDurationMs;
  }
  if (state.lastUserInputAtMs !== null) {
    if (agentState === 'working' || agentState === 'thinking' || agentState === 'tool_use') {
      return Math.max(0, nowMs - state.lastUserInputAtMs);
    }
    if (state.lastTranscriptEventAtMs !== null && state.lastTranscriptEventAtMs >= state.lastUserInputAtMs) {
      return state.lastTranscriptEventAtMs - state.lastUserInputAtMs;
    }
  }
  return null;
}

export function computeTimingMetrics(options: {
  state: SessionState;
  agentState: NormalizedAgentState;
  extensions: TimingExtensionInput;
  nowMs: number;
}): TimingMetricsView {
  const { state, agentState, extensions, nowMs } = options;
  const sessionAnchor = state.sessionStartedAtMs ?? state.firstSeenAtMs;
  const sessionDurationMs = Number.isFinite(sessionAnchor) ? Math.max(0, nowMs - sessionAnchor) : null;
  const taskDurationMs = resolveTaskDurationMs(state, agentState, nowMs);
  const lastRequestDurationMs = extensions.requestDurationMs ?? state.lastRequestDurationMs;

  const toolFromIntervals = totalToolDurationMs(state);
  const toolExecutionDurationMs =
    extensions.toolDurationMs !== null
      ? Math.max(extensions.toolDurationMs, toolFromIntervals)
      : toolFromIntervals > 0
        ? toolFromIntervals
        : null;

  const modelBase =
    extensions.generationDurationMs !== null
      ? Math.max(extensions.generationDurationMs, state.cumulativeModelGenDurationMs)
      : state.cumulativeModelGenDurationMs;
  const modelGenerationDurationMs = modelBase > 0 ? modelBase : null;

  const activeSum = (modelGenerationDurationMs ?? 0) + (toolExecutionDurationMs ?? 0);
  const agentActiveTimeMs =
    activeSum > 0 ? (sessionDurationMs !== null ? Math.min(sessionDurationMs, activeSum) : activeSum) : null;
  const agentIdleTimeMs =
    sessionDurationMs !== null && agentActiveTimeMs !== null
      ? Math.max(0, sessionDurationMs - agentActiveTimeMs)
      : null;

  return {
    sessionDurationMs,
    taskDurationMs,
    lastRequestDurationMs,
    modelGenerationDurationMs,
    toolExecutionDurationMs,
    agentActiveTimeMs,
    agentIdleTimeMs,
  };
}
