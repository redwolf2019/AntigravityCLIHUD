import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { processHookPayload } from '../src/session/hooks.js';
import { loadSessionState } from '../src/session/store.js';
import { readTranscriptIncremental } from '../src/transcript/reader.js';
import { createTempWorkspace } from './helpers.js';

function testIncrementalAndRotation(): void {
  const ws = createTempWorkspace();
  try {
    const logPath = path.join(ws.rootDir, 'transcript.jsonl');
    const line1 = `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: '2026-11-17T02:00:00Z' })}\n`;
    const line2 = `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-11-17T02:00:01Z', input_tokens: 100, cache_read_tokens: 50, output_tokens: 40, tool_calls: [{ name: 'read_file' }] })}\n`;
    const line3 = `${JSON.stringify({ step_index: 2, type: 'GENERIC', status: 'DONE', created_at: '2026-11-17T02:00:03Z', content: 'Created At: 2026-11-17T10:00:03+08:00\nCompleted At: 2026-11-17T10:00:05+08:00\nok' })}\n`;

    fs.writeFileSync(logPath, line1 + line2);
    const first = readTranscriptIncremental({ transcriptPath: logPath, previousOffset: 0, maxReadBytes: 4096 });
    assert.equal(first.modelSteps.length, 1);
    assert.equal(first.sessionStartedAtMs, Date.parse('2026-11-17T02:00:00Z'));

    fs.appendFileSync(logPath, line3);
    const second = readTranscriptIncremental({ transcriptPath: logPath, previousOffset: first.nextOffset, maxReadBytes: 4096 });
    assert.equal(second.reset, false);
    assert.equal(second.modelSteps.length, 0);
    assert.equal(second.toolIntervals.length, 1);
    assert.equal(second.toolIntervals[0]!.endMs - second.toolIntervals[0]!.startMs, 2000);

    fs.writeFileSync(logPath, line1);
    assert.equal(readTranscriptIncremental({ transcriptPath: logPath, previousOffset: second.nextOffset, maxReadBytes: 4096 }).reset, true);
  } finally {
    ws.cleanup();
  }
}

function testBoundedLargeTranscript(): void {
  const ws = createTempWorkspace();
  try {
    const logPath = path.join(ws.rootDir, 'large.jsonl');
    const firstLine = `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: '2026-11-17T01:00:00Z' })}\n`;
    const filler = `${JSON.stringify({ step_index: 1, type: 'GENERIC', content: 'x'.repeat(500) })}\n`;
    const tailLine = `${JSON.stringify({ step_index: 99, type: 'PLANNER_RESPONSE', created_at: '2026-11-17T01:10:00Z', input_tokens: 10, output_tokens: 20 })}\n`;
    fs.writeFileSync(logPath, firstLine + filler.repeat(30) + tailLine);

    const res = readTranscriptIncremental({ transcriptPath: logPath, previousOffset: 0, maxReadBytes: 4096 });
    assert.equal(res.truncated, true);
    assert.equal(res.sessionStartedAtMs, Date.parse('2026-11-17T01:00:00Z'));
    assert.equal(res.modelSteps.length, 1);
    assert.equal(res.modelSteps[0]?.outputTokens, 20);
  } finally {
    ws.cleanup();
  }
}

function testPassiveHooksContract(): void {
  const ws = createTempWorkspace();
  try {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const hooksManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'hooks.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    assert.equal(hooksManifest['agy-observability-hud']?.PreToolUse, undefined);

    const base = { conversationId: 'hook-s1', cwd: ws.projectDir };
    assert.deepEqual(processHookPayload(JSON.stringify({ ...base, hookEventName: 'SessionStart' }), { homeDir: ws.hudHomeDir, nowMs: 1000 }).response, {});
    processHookPayload(JSON.stringify({ ...base, hookEventName: 'PreInvocation' }), { homeDir: ws.hudHomeDir, nowMs: 2000 });
    processHookPayload(JSON.stringify({ ...base, hookEventName: 'PostToolUse', toolCall: { id: 't1', name: 'run_command' }, error: 'exit 1' }), { homeDir: ws.hudHomeDir, nowMs: 2500 });
    processHookPayload(JSON.stringify({ ...base, hookEventName: 'PostToolUse', toolCall: { id: 't1', name: 'run_command' }, error: 'exit 1' }), { homeDir: ws.hudHomeDir, nowMs: 2550 });
    const stopOut = processHookPayload(JSON.stringify({ ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' }), { homeDir: ws.hudHomeDir, nowMs: 3600 });

    assert.deepEqual(stopOut.response, { decision: 'allow' });
    const saved = loadSessionState(ws.hudHomeDir, 'hook-s1', 4000);
    assert.equal(saved.hookToolCalls, 1);
    assert.equal(saved.hookToolErrors, 1);
    assert.equal(saved.lastToolName, 'run_command');
    assert.equal(saved.lastCompletedTaskDurationMs, 1600);
  } finally {
    ws.cleanup();
  }
}

describe('incremental transcript parsing and passive hooks', () => {
  it('reads incremental transcript deltas by byteOffset and handles file rotation', testIncrementalAndRotation);
  it('bounds initial read on large transcripts while retaining step-0 start timestamp', testBoundedLargeTranscript);
  it('records ms timings and deduplicated tool stats via passive hooks without PreToolUse', testPassiveHooksContract);
});
