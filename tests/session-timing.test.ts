import * as assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { computeTimingMetrics, mergeToolIntervals, sumIntervalsMs } from '../src/metrics/timing.js';
import {
  loadSessionState,
  pruneExpiredSessions,
  resolveSessionFilePath,
  sanitizeSessionKey,
  updateSessionStateAtomic,
} from '../src/session/store.js';
import { TimingExtensionInput } from '../src/statusline/types.js';
import { createTempWorkspace } from './helpers.js';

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

function testToolIntervalMerging(): void {
  const merged = mergeToolIntervals(
    [{ startMs: 1000, endMs: 4000 }],
    [
      { startMs: 2000, endMs: 6000 },
      { startMs: 8000, endMs: 9500 },
      { startMs: 5000, endMs: 3000 },
    ],
  );
  assert.deepEqual(merged, [
    { startMs: 1000, endMs: 6000 },
    { startMs: 8000, endMs: 9500 },
  ]);
  assert.equal(sumIntervalsMs(merged), 6500);
}

function testSessionIsolation(): void {
  const ws = createTempWorkspace();
  try {
    const evilKey = sanitizeSessionKey('../../etc/passwd');
    assert.ok(!evilKey.includes('/') && !evilKey.includes('..'));
    assert.notEqual(resolveSessionFilePath(ws.hudHomeDir, 'sess-A'), resolveSessionFilePath(ws.hudHomeDir, 'sess-B'));
    updateSessionStateAtomic(ws.hudHomeDir, 'sess-A', 1000, (s) => {
      s.transcriptTotals.outputTokens = 111;
    });
    updateSessionStateAtomic(ws.hudHomeDir, 'sess-B', 1000, (s) => {
      s.transcriptTotals.outputTokens = 222;
    });
    assert.equal(loadSessionState(ws.hudHomeDir, 'sess-A', 2000).transcriptTotals.outputTokens, 111);
    assert.equal(loadSessionState(ws.hudHomeDir, 'sess-B', 2000).transcriptTotals.outputTokens, 222);
  } finally {
    ws.cleanup();
  }
}

function testSkewAndTimingDistinction(): void {
  const ws = createTempWorkspace();
  try {
    const st = loadSessionState(ws.hudHomeDir, 'sess-skew', 10000);
    st.sessionStartedAtMs = 15000;
    st.currentTaskStartedAtMs = 12000;
    st.cumulativeModelGenDurationMs = 2500;
    st.mergedToolIntervals = [{ startMs: 2000, endMs: 3500 }];
    const skewed = computeTimingMetrics({ state: st, agentState: 'working', extensions: NO_EXT, nowMs: 10000 });
    assert.equal(skewed.sessionDurationMs, 0);
    assert.equal(skewed.taskDurationMs, 0);

    const normal = computeTimingMetrics({ state: st, agentState: 'working', extensions: NO_EXT, nowMs: 25000 });
    assert.equal(normal.sessionDurationMs, 10000);
    assert.equal(normal.taskDurationMs, 13000);
    assert.equal(normal.modelGenerationDurationMs, 2500);
    assert.equal(normal.toolExecutionDurationMs, 1500);
    assert.equal(normal.agentActiveTimeMs, 4000);
    assert.equal(normal.agentIdleTimeMs, 6000);
  } finally {
    ws.cleanup();
  }
}

function testSessionPruning(): void {
  const ws = createTempWorkspace();
  try {
    const oldFile = resolveSessionFilePath(ws.hudHomeDir, 'old-sess');
    const newFile = resolveSessionFilePath(ws.hudHomeDir, 'new-sess');
    updateSessionStateAtomic(ws.hudHomeDir, 'old-sess', 1000, () => {});
    updateSessionStateAtomic(ws.hudHomeDir, 'new-sess', 1000, () => {});
    const oldDate = new Date(Date.now() - 10 * 86_400_000);
    fs.utimesSync(oldFile, oldDate, oldDate);

    assert.equal(pruneExpiredSessions(ws.hudHomeDir, 7, Date.now()), 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(newFile), true);
  } finally {
    ws.cleanup();
  }
}

function spawnHookWorker(hookSh: string, hudHomeDir: string, id: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(hookSh, [], {
      env: { ...process.env, AGY_HUD_HOME: hudHomeDir, AGY_HUD_NODE: process.execPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
    child.stdin.end(JSON.stringify({ hookEventName: 'PostToolUse', conversationId: 'race-s1', toolCall: { id, name: 'read_file' } }));
  });
}

async function testConcurrentWrites(): Promise<void> {
  const ws = createTempWorkspace();
  const repoRoot = path.resolve(import.meta.dirname, '..', '..');
  const hookSh = path.join(repoRoot, 'bin', 'agy-hud-hook.sh');
  try {
    const codes = await Promise.all(
      Array.from({ length: 6 }, (_, i) => spawnHookWorker(hookSh, ws.hudHomeDir, `tool-${i}`)),
    );
    assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
    const finalState = loadSessionState(ws.hudHomeDir, 'race-s1', Date.now());
    assert.equal(finalState.hookToolCalls, 6);
  } finally {
    ws.cleanup();
  }
}

describe('session isolation, timing accumulation, and concurrent store', () => {
  it('merges overlapping parallel tool intervals without double-counting', testToolIntervalMerging);
  it('isolates multiple sessions and prevents path traversal in session IDs', testSessionIsolation);
  it('clamps negative clock skew and distinguishes wall, model, tool, active, and idle time', testSkewAndTimingDistinction);
  it('prunes expired session files while retaining recent sessions', testSessionPruning);
  it('preserves every update under concurrent subprocess hook invocations', testConcurrentWrites);
});
