import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { redactSensitiveText } from '../src/cli/io.js';
import { createTempWorkspace, stripAnsi } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const statuslineSh = path.join(repoRoot, 'bin', 'statusline.sh');
const titleSh = path.join(repoRoot, 'bin', 'title.sh');
const hookSh = path.join(repoRoot, 'bin', 'agy-hud-hook.sh');

function testSubprocessFlow(): void {
  const ws = createTempWorkspace();
  try {
    const env = { ...process.env, AGY_HUD_HOME: ws.hudHomeDir, AGY_HUD_NODE: process.execPath, NO_COLOR: '1' };
    const preHookOut = execFileSync(hookSh, [], {
      input: JSON.stringify({ hookEventName: 'PreInvocation', conversationId: 'e2e-1', cwd: repoRoot }),
      encoding: 'utf8',
      env,
    });
    assert.equal(preHookOut.trim(), '{}');

    const stopHookOut = execFileSync(hookSh, [], {
      input: JSON.stringify({ hookEventName: 'Stop', conversationId: 'e2e-1', cwd: repoRoot, terminationReason: 'NO_TOOL_CALL' }),
      encoding: 'utf8',
      env,
    });
    assert.deepEqual(JSON.parse(stopHookOut.trim()), { decision: 'allow' });

    const payload = JSON.stringify({
      session_id: 'e2e-1',
      cwd: repoRoot,
      model: { id: 'Orchestrator (Carbon)', display_name: 'Orchestrator (Carbon)' },
      plan_tier: 'Google AI Pro',
      agent_state: 'idle',
      context_window: {
        context_window_size: 1048576,
        current_usage: { input_tokens: 12000, output_tokens: 450, cache_read_input_tokens: 30000 },
      },
      quota: { 'gemini-5h': { remaining_fraction: 0.91, reset_in_seconds: 7200 } },
      terminal_width: 110,
    });

    const plain = stripAnsi(execFileSync(statuslineSh, [], { input: payload, encoding: 'utf8', env }));
    assert.match(plain, /Orchestrator \(Carbon\)/);
    assert.match(plain, /91%/);
    assert.ok(plain.split('\n').length >= 4);

    const titleOut = execFileSync(titleSh, [], { input: payload, encoding: 'utf8', env }).trim();
    assert.equal(titleOut, stripAnsi(titleOut));
    assert.equal(titleOut.includes('\n'), false);
    assert.match(titleOut, /Orchestrator \(Carbon\)/);
  } finally {
    ws.cleanup();
  }
}

function testErrorRecoveryAndRedaction(): void {
  const ws = createTempWorkspace();
  try {
    const env = { ...process.env, AGY_HUD_HOME: ws.hudHomeDir, AGY_HUD_NODE: process.execPath };
    const out = execFileSync(statuslineSh, [], { input: '{not-valid-json', encoding: 'utf8', env });
    assert.ok(out.trim().length > 0);
    const redacted = redactSensitiveText('token=sk-1234567890abcdef Bearer ya29.secret_tok user@example.com');
    assert.equal(redacted.includes('sk-1234567890abcdef'), false);
    assert.equal(redacted.includes('ya29.secret_tok'), false);
    assert.equal(redacted.includes('user@example.com'), false);
  } finally {
    ws.cleanup();
  }
}

function testLatencyBudget(): void {
  const ws = createTempWorkspace();
  try {
    const env = { ...process.env, AGY_HUD_HOME: ws.hudHomeDir, AGY_HUD_NODE: process.execPath, NO_COLOR: '1' };
    const payload = JSON.stringify({
      session_id: 'perf-1',
      cwd: ws.projectDir,
      model: { id: 'gemini-2.5-flash', display_name: 'Gemini 2.5 Flash' },
      agent_state: 'working',
      vcs: { branch: 'main', dirty: false },
      context_window: { context_window_size: 1048576, current_usage: { input_tokens: 5000, output_tokens: 300 } },
      quota: { 'gemini-5h': { remaining_fraction: 0.88, reset_in_seconds: 3600 } },
    });

    fs.mkdirSync(ws.hudHomeDir, { recursive: true });
    const durations: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const t0 = performance.now();
      execFileSync(statuslineSh, [], { input: payload, encoding: 'utf8', env });
      durations.push(performance.now() - t0);
    }
    durations.sort((a, b) => a - b);
    const medianMs = durations[Math.floor(durations.length / 2)] ?? 0;
    const budgetMs = process.env.CI ? 500 : 100;
    assert.ok(medianMs < budgetMs, `Expected <${budgetMs}ms subprocess render, got median ${medianMs.toFixed(1)}ms`);
  } finally {
    ws.cleanup();
  }
}

describe('end-to-end shell execution, redaction, and latency budget', () => {
  it('executes statusline.sh and agy-hud-hook.sh cleanly via subprocess with exit code 0', testSubprocessFlow);
  it('recovers gracefully with exit 0 on malformed stdin and redacts sensitive tokens in debug output', testErrorRecoveryAndRedaction);
  it('meets < 100ms median render latency on real subprocess statusline invocations', testLatencyBudget);
});
