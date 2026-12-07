import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';
import { TranscriptDelta, TranscriptModelStep } from '../transcript/types.js';
import { ModelTokenBucket, SessionState, TranscriptTotalsState } from './types.js';

export function sanitizeSessionKey(rawSessionId: string | null): string {
  if (!rawSessionId || rawSessionId.trim().length === 0) {
    return 'default';
  }
  const trimmed = rawSessionId.trim();
  if (/^[A-Za-z0-9_-]{1,96}$/.test(trimmed)) {
    return trimmed;
  }
  return `h_${crypto.createHash('sha256').update(trimmed).digest('hex').slice(0, 32)}`;
}

export function resolveSessionsDir(homeDir: string): string {
  return path.join(homeDir, 'sessions');
}

export function resolveSessionFilePath(homeDir: string, sessionId: string | null): string {
  return path.join(resolveSessionsDir(homeDir), `${sanitizeSessionKey(sessionId)}.json`);
}

const BLOCKED_MODEL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function createEmptyTranscriptTotals(): TranscriptTotalsState {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    thinkingTokens: 0,
    modelStepCount: 0,
    toolCalls: 0,
    toolErrors: 0,
    subagentInvocations: 0,
    byModel: {},
  };
}

export function recordTranscriptStepTotals(totals: TranscriptTotalsState, step: TranscriptModelStep): void {
  totals.inputTokens += step.inputTokens;
  totals.outputTokens += step.outputTokens;
  totals.cacheReadTokens += step.cacheReadTokens;
  totals.cacheWriteTokens += step.cacheWriteTokens;
  totals.thinkingTokens += step.thinkingTokens;
  totals.modelStepCount += 1;
  totals.toolCalls += step.toolNames.length;
  totals.subagentInvocations += step.subagentInvocations;
  if (step.errored) {
    totals.toolErrors += 1;
  }
  const modelKey = step.model?.trim() ?? '';
  if (modelKey.length === 0 || BLOCKED_MODEL_KEYS.has(modelKey)) {
    return;
  }
  const existing = Object.prototype.hasOwnProperty.call(totals.byModel, modelKey)
    ? totals.byModel[modelKey]
    : undefined;
  const bucket: ModelTokenBucket = existing ?? {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    over200kInputTokens: 0,
    over200kOutputTokens: 0,
    over200kCacheReadTokens: 0,
    over200kCacheWriteTokens: 0,
  };
  const promptSize = step.inputTokens + step.cacheReadTokens + step.cacheWriteTokens;
  if (promptSize > 200_000) {
    bucket.over200kInputTokens += step.inputTokens;
    bucket.over200kOutputTokens += step.outputTokens;
    bucket.over200kCacheReadTokens += step.cacheReadTokens;
    bucket.over200kCacheWriteTokens += step.cacheWriteTokens;
  } else {
    bucket.inputTokens += step.inputTokens;
    bucket.outputTokens += step.outputTokens;
    bucket.cacheReadTokens += step.cacheReadTokens;
    bucket.cacheWriteTokens += step.cacheWriteTokens;
  }
  totals.byModel[modelKey] = bucket;
}

export function applyTranscriptDeltaCommon(state: SessionState, delta: TranscriptDelta): TranscriptModelStep | null {
  if (delta.reset) {
    state.transcriptTotals = createEmptyTranscriptTotals();
    state.mergedToolIntervals = [];
    state.archivedToolDurationMs = 0;
  }
  state.transcriptByteOffset = delta.nextOffset;
  if (delta.sessionStartedAtMs !== null && state.sessionStartedAtMs === null) {
    state.sessionStartedAtMs = delta.sessionStartedAtMs;
  }
  if (delta.lastUserInputAtMs !== null) {
    state.lastUserInputAtMs = delta.lastUserInputAtMs;
  }
  if (delta.lastEventAtMs !== null) {
    state.lastTranscriptEventAtMs = delta.lastEventAtMs;
  }
  for (const step of delta.modelSteps) {
    recordTranscriptStepTotals(state.transcriptTotals, step);
  }
  state.transcriptTotals.toolErrors += delta.toolResultErrors;
  const latestStep = delta.modelSteps[delta.modelSteps.length - 1] ?? null;
  if (latestStep) {
    state.lastTurnTokens = {
      inputTokens: latestStep.inputTokens,
      outputTokens: latestStep.outputTokens,
      cacheReadTokens: latestStep.cacheReadTokens,
      cacheWriteTokens: latestStep.cacheWriteTokens,
    };
  }
  return latestStep;
}

const EMPTY_TURN_TOKENS = {
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
};

export function createInitialSessionState(sessionId: string | null, nowMs: number): SessionState {
  const key = sanitizeSessionKey(sessionId);
  return {
    version: 1,
    sessionId: sessionId && sessionId.trim().length > 0 ? sessionId.trim() : key,
    firstSeenAtMs: nowMs,
    sessionStartedAtMs: null,
    lastUpdatedAtMs: nowMs,
    lastActiveAtMs: nowMs,
    currentTaskStartedAtMs: null,
    lastCompletedTaskDurationMs: null,
    lastUserInputAtMs: null,
    lastTranscriptEventAtMs: null,
    activeInvocationStartedAtMs: null,
    activeInvocationBaseOutputTokens: 0,
    activeInvocationToolStartIdx: 0,
    lastRequestDurationMs: null,
    lastRequestSource: 'none',
    cumulativeModelGenDurationMs: 0,
    archivedToolDurationMs: 0,
    mergedToolIntervals: [],
    transcriptByteOffset: 0,
    transcriptTotals: createEmptyTranscriptTotals(),
    lastTurnTokens: { ...EMPTY_TURN_TOKENS },
    speedSamples: [],
    seenHookToolIds: [],
    hookToolCalls: 0,
    hookToolErrors: 0,
    lastToolName: null,
    lastAgentState: null,
  };
}

function nonNegFinite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function sanitizeByModelMap(raw: unknown): Record<string, ModelTokenBucket> {
  const out: Record<string, ModelTokenBucket> = {};
  if (!isPlainObject(raw)) {
    return out;
  }
  for (const [key, val] of Object.entries(raw)) {
    const clean = key.trim();
    if (clean.length === 0 || BLOCKED_MODEL_KEYS.has(clean) || !isPlainObject(val)) {
      continue;
    }
    out[clean] = {
      inputTokens: nonNegFinite(val.inputTokens),
      outputTokens: nonNegFinite(val.outputTokens),
      cacheReadTokens: nonNegFinite(val.cacheReadTokens),
      cacheWriteTokens: nonNegFinite(val.cacheWriteTokens),
      over200kInputTokens: nonNegFinite(val.over200kInputTokens),
      over200kOutputTokens: nonNegFinite(val.over200kOutputTokens),
      over200kCacheReadTokens: nonNegFinite(val.over200kCacheReadTokens),
      over200kCacheWriteTokens: nonNegFinite(val.over200kCacheWriteTokens),
    };
  }
  return out;
}

function hydrateSessionState(raw: unknown, sessionId: string | null, nowMs: number): SessionState {
  const base = createInitialSessionState(sessionId, nowMs);
  if (!isPlainObject(raw) || raw.version !== 1) {
    return base;
  }
  const merged = { ...base, ...(raw as Partial<SessionState>) };
  const rawTotals = isPlainObject(raw.transcriptTotals) ? raw.transcriptTotals : null;
  merged.transcriptTotals = rawTotals
    ? {
        ...base.transcriptTotals,
        ...(rawTotals as Partial<SessionState['transcriptTotals']>),
        byModel: sanitizeByModelMap(rawTotals.byModel),
      }
    : base.transcriptTotals;
  merged.lastTurnTokens = isPlainObject(raw.lastTurnTokens)
    ? { ...base.lastTurnTokens, ...(raw.lastTurnTokens as Partial<SessionState['lastTurnTokens']>) }
    : base.lastTurnTokens;
  merged.archivedToolDurationMs = nonNegFinite(raw.archivedToolDurationMs);
  merged.mergedToolIntervals = Array.isArray(raw.mergedToolIntervals) ? merged.mergedToolIntervals : [];
  merged.speedSamples = Array.isArray(raw.speedSamples) ? merged.speedSamples.slice(-50) : [];
  merged.seenHookToolIds = Array.isArray(raw.seenHookToolIds) ? merged.seenHookToolIds.slice(-200) : [];
  return merged;
}

export function loadSessionState(homeDir: string, sessionId: string | null, nowMs: number): SessionState {
  const filePath = resolveSessionFilePath(homeDir, sessionId);
  const read = readJsonFileSafe(filePath);
  if (!read.ok) {
    return createInitialSessionState(sessionId, nowMs);
  }
  return hydrateSessionState(read.value, sessionId, nowMs);
}

export function saveSessionState(homeDir: string, state: SessionState): void {
  const filePath = resolveSessionFilePath(homeDir, state.sessionId);
  const bounded: SessionState = {
    ...state,
    speedSamples: state.speedSamples.slice(-50),
    seenHookToolIds: state.seenHookToolIds.slice(-200),
  };
  atomicWriteFileSync(filePath, JSON.stringify(bounded));
}

function sleepSync(ms: number): void {
  const shared = new SharedArrayBuffer(4);
  const view = new Int32Array(shared);
  Atomics.wait(view, 0, 0, ms);
}

function acquireAdvisoryLock(lockPath: string, timeoutMs = 80): boolean {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      fs.writeSync(fd, `${process.pid}\n`);
      fs.closeSync(fd);
      return true;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        return false;
      }
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 500) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      sleepSync(4);
    }
  }
  return false;
}

export function updateSessionStateAtomic<T>(
  homeDir: string,
  sessionId: string | null,
  nowMs: number,
  mutator: (state: SessionState) => T,
): T {
  const filePath = resolveSessionFilePath(homeDir, sessionId);
  const lockPath = `${filePath}.lock`;
  const locked = acquireAdvisoryLock(lockPath);
  try {
    const state = loadSessionState(homeDir, sessionId, nowMs);
    const result = mutator(state);
    saveSessionState(homeDir, state);
    return result;
  } finally {
    if (locked) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
      }
    }
  }
}

function removeOverQuotaSessions(
  files: { filePath: string; mtimeMs: number }[],
  maxFiles: number,
): number {
  if (files.length <= maxFiles) {
    return 0;
  }
  let removed = 0;
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const stale of files.slice(0, files.length - maxFiles)) {
    try {
      fs.unlinkSync(stale.filePath);
      removed += 1;
    } catch {
    }
  }
  return removed;
}

export function pruneExpiredSessions(
  homeDir: string,
  retentionDays: number,
  nowMs: number,
  maxFiles = 100,
): number {
  const sessionsDir = resolveSessionsDir(homeDir);
  const markerPath = path.join(sessionsDir, '.last-prune');
  try {
    if (nowMs - fs.statSync(markerPath).mtimeMs < 600_000) {
      return 0;
    }
  } catch {
  }
  if (!fs.existsSync(sessionsDir)) {
    return 0;
  }
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 86_400_000;
  const files: { filePath: string; mtimeMs: number }[] = [];
  let deleted = 0;

  for (const name of fs.readdirSync(sessionsDir)) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const full = path.join(sessionsDir, name);
    try {
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoffMs) {
        fs.unlinkSync(full);
        deleted += 1;
      } else {
        files.push({ filePath: full, mtimeMs: st.mtimeMs });
      }
    } catch {
    }
  }

  deleted += removeOverQuotaSessions(files, maxFiles);
  try {
    atomicWriteFileSync(markerPath, `${nowMs}\n`);
  } catch {
  }
  return deleted;
}
