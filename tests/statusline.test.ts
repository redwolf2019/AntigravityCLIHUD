import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseStatusLineJson } from '../src/statusline/parser.js';

function testV15SnakeCasePayload(): void {
  const raw = `\uFEFF${JSON.stringify({
    version: '1.5.9',
    session_id: 'sess-abc',
    conversation_title: 'Test session',
    cwd: '/tmp/repo',
    workspace: { current_dir: '/tmp/repo', project_dir: '/tmp/repo' },
    model: { id: 'Orchestrator (Carbon)', display_name: 'Orchestrator (Carbon)' },
    plan_tier: 'Google AI Pro',
    email: 'dev@example.com',
    agent_state: 'working',
    vcs: { type: 'git', branch: 'main', dirty: true },
    context_window: {
      total_input_tokens: 10000,
      total_output_tokens: 2000,
      context_window_size: 1048576,
      used_percentage: 1.5,
      current_usage: { input_tokens: 500, output_tokens: 200, cache_read_input_tokens: 800, cache_creation_input_tokens: 50 },
    },
    subagents: [{ name: 'res', role: 'research', status: 'running', model: 'gemini-4-argon' }],
    task_count: 2,
    terminal_width: 112,
  })}`;
  const parsed = parseStatusLineJson(raw);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.provider, 'Google');
  assert.equal(parsed.modelDisplayName, 'Orchestrator (Carbon)');
  assert.equal(parsed.effort, null);
  assert.equal(parsed.agentState, 'working');
  assert.equal(parsed.vcsBranch, 'main');
  assert.equal(parsed.vcsDirty, true);
  assert.equal(parsed.contextWindow.currentUsage?.cacheReadTokens, 800);
  assert.equal(parsed.subagents[0]?.model, 'gemini-4-argon');
  assert.equal(parsed.taskCount, 2);
}

function testEffortAndCamelCase(): void {
  const parsed = parseStatusLineJson(
    JSON.stringify({
      conversationId: 'conv-2',
      model: { id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5 (High)' },
      agentState: 'tool-use',
      contextWindow: {
        contextWindowSize: 200000,
        currentUsage: { inputTokens: 1200, outputTokens: 400, cacheReadTokens: 3000, cacheWriteTokens: 100 },
      },
      performance: { ttft_ms: 420, request_duration_ms: 2420 },
    }),
  );
  assert.equal(parsed.valid, true);
  assert.equal(parsed.sessionId, 'conv-2');
  assert.equal(parsed.provider, 'Anthropic');
  assert.equal(parsed.modelDisplayName, 'Claude Sonnet 5.5');
  assert.equal(parsed.effort, 'High');
  assert.equal(parsed.agentState, 'tool_use');
  assert.equal(parsed.extensions.ttftMs, 420);
  assert.equal(parsed.extensions.requestDurationMs, 2420);
}

function testLegacyAndInvalidPayloads(): void {
  const legacy = parseStatusLineJson(JSON.stringify({ model: 'gpt-4.1', effort: 'xhigh', agent_state: 'thinking' }));
  assert.equal(legacy.valid, true);
  assert.equal(legacy.provider, 'OpenAI');
  assert.equal(legacy.effort, 'XHigh');

  for (const bad of ['', '   ', '{invalid', '[]', '"hello"', '123']) {
    const parsed = parseStatusLineJson(bad);
    assert.equal(parsed.valid, false);
    assert.ok(parsed.parseError !== null);
    assert.equal(parsed.modelDisplayName, 'Unknown Model');
  }
}

describe('statusLine JSON parsing and version compatibility', () => {
  it('parses Antigravity 1.5.x snake_case payload with BOM and effort disambiguation', testV15SnakeCasePayload);
  it('extracts reasoning effort suffix without duplicating it and handles camelCase variants', testEffortAndCamelCase);
  it('handles legacy string model and recovers safely on malformed payloads', testLegacyAndInvalidPayloads);
});
