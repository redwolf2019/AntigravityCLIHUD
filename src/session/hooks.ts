import { loadEffectiveConfig, stripUtf8Bom } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';
import { readTranscriptIncremental } from '../transcript/reader.js';
import { foldToolIntervalsIntoState, totalToolDurationMs } from '../metrics/timing.js';
import { applyTranscriptDeltaCommon, updateSessionStateAtomic } from './store.js';
import { SessionState } from './types.js';

export interface HookOutcome {
  ok: boolean;
  eventName: string;
  response: Record<string, unknown>;
}

function strVal(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function applyTranscriptSync(
  state: SessionState,
  transcriptPath: string | null,
  maxBytes: number,
  nowMs: number,
): void {
  const delta = readTranscriptIncremental({
    transcriptPath,
    previousOffset: state.transcriptByteOffset,
    maxReadBytes: maxBytes,
  });
  applyTranscriptDeltaCommon(state, delta);
  foldToolIntervalsIntoState(state, delta.toolIntervals);
  state.lastUpdatedAtMs = nowMs;
}

function handleInvocationFinish(state: SessionState, nowMs: number): void {
  if (state.activeInvocationStartedAtMs === null) {
    return;
  }
  const wallMs = Math.max(0, nowMs - state.activeInvocationStartedAtMs);
  const currentToolTotalMs = totalToolDurationMs(state);
  const deltaToolMs = Math.max(0, currentToolTotalMs - state.activeInvocationToolStartIdx);
  const modelMs = Math.max(0, wallMs - deltaToolMs);
  const deltaOut = Math.max(0, state.transcriptTotals.outputTokens - state.activeInvocationBaseOutputTokens);

  state.lastRequestDurationMs = wallMs;
  state.lastRequestSource = 'hook_ms';
  state.cumulativeModelGenDurationMs += modelMs;

  if (deltaOut > 0 && modelMs > 0) {
    state.speedSamples = state.speedSamples
      .concat({
        timestampMs: nowMs,
        outputTokens: deltaOut,
        durationMs: modelMs,
        genDurationMs: null,
        ttftMs: null,
        source: 'hook_ms',
      })
      .slice(-50);
  }

  state.activeInvocationStartedAtMs = null;
}

function handlePostToolUse(state: SessionState, payload: Record<string, unknown>, nowMs: number): void {
  const toolCall = isPlainObject(payload.toolCall) ? payload.toolCall : {};
  const toolId = strVal(toolCall, 'id');
  const toolName = strVal(toolCall, 'name');
  const errorStr = strVal(payload, 'error');

  if (toolName) {
    state.lastToolName = toolName;
  }
  if (toolId && state.seenHookToolIds.includes(toolId)) {
    return;
  }
  if (toolId) {
    state.seenHookToolIds = state.seenHookToolIds.concat(toolId).slice(-200);
  }
  state.hookToolCalls += 1;
  if (errorStr) {
    state.hookToolErrors += 1;
  }
  state.lastActiveAtMs = nowMs;
}

function applyHookEventToState(
  state: SessionState,
  eventName: string,
  payload: Record<string, unknown>,
  transcriptPath: string | null,
  maxReadBytes: number,
  nowMs: number,
): void {
  applyTranscriptSync(state, transcriptPath, maxReadBytes, nowMs);
  state.lastActiveAtMs = nowMs;

  if (eventName === 'SessionStart') {
    state.sessionStartedAtMs = state.sessionStartedAtMs ?? nowMs;
    return;
  }
  if (eventName === 'PreInvocation') {
    state.sessionStartedAtMs = state.sessionStartedAtMs ?? nowMs;
    state.currentTaskStartedAtMs = state.currentTaskStartedAtMs ?? nowMs;
    state.activeInvocationStartedAtMs = nowMs;
    state.activeInvocationBaseOutputTokens = state.transcriptTotals.outputTokens;
    state.activeInvocationToolStartIdx = totalToolDurationMs(state);
    return;
  }
  if (eventName === 'PostToolUse') {
    handlePostToolUse(state, payload, nowMs);
    return;
  }
  if (eventName === 'PostInvocation') {
    handleInvocationFinish(state, nowMs);
    return;
  }
  if (eventName === 'Stop') {
    handleInvocationFinish(state, nowMs);
    if (state.currentTaskStartedAtMs !== null) {
      state.lastCompletedTaskDurationMs = Math.max(0, nowMs - state.currentTaskStartedAtMs);
      state.currentTaskStartedAtMs = null;
    }
  }
}

export function processHookPayload(
  rawInput: string,
  options?: { homeDir?: string; nowMs?: number },
): HookOutcome {
  const nowMs = options?.nowMs ?? Date.now();
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripUtf8Bom(rawInput)) as unknown;
  } catch {
    return { ok: false, eventName: 'unknown', response: {} };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, eventName: 'unknown', response: {} };
  }
  const eventName = strVal(parsed, 'hookEventName') ?? 'unknown';
  const sessionId = strVal(parsed, 'conversationId', 'sessionId', 'conversation_id', 'session_id');
  const transcriptPath = strVal(parsed, 'transcriptPath', 'transcript_path');
  const cwd = strVal(parsed, 'cwd');
  const loaded = loadEffectiveConfig({ homeDir: options?.homeDir, projectDir: cwd ?? undefined });

  updateSessionStateAtomic(loaded.homeDir, sessionId, nowMs, (state) => {
    applyHookEventToState(
      state,
      eventName,
      parsed,
      transcriptPath,
      loaded.config.cache.maxTranscriptReadBytes,
      nowMs,
    );
  });

  if (eventName === 'Stop') {
    return { ok: true, eventName, response: { decision: 'allow' } };
  }
  return { ok: true, eventName, response: {} };
}
