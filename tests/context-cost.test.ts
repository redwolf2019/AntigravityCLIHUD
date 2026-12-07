import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_HUD_CONFIG } from '../src/config/schema.js';
import { buildHudViewModel } from '../src/metrics/engine.js';
import { HudViewModel } from '../src/metrics/types.js';
import { createInitialSessionState } from '../src/session/store.js';
import { parseStatusLineJson } from '../src/statusline/parser.js';
import { GitWorkspaceInfo } from '../src/statusline/types.js';
import { TranscriptDelta } from '../src/transcript/types.js';
import { createTempWorkspace } from './helpers.js';

const EMPTY_DELTA: TranscriptDelta = {
  reset: false,
  nextOffset: 0,
  bytesRead: 0,
  truncated: false,
  sessionStartedAtMs: null,
  lastUserInputAtMs: null,
  modelSteps: [],
  toolResultCount: 0,
  toolResultErrors: 0,
  toolIntervals: [],
  lastEventAtMs: null,
};

const GIT_STUB: GitWorkspaceInfo = {
  isRepo: true,
  repoRoot: '/tmp/repo',
  projectName: 'repo',
  branch: 'main',
  dirty: false,
  detached: false,
};

function evalView(payload: Record<string, unknown>, hudHomeDir: string): HudViewModel {
  const parsed = parseStatusLineJson(JSON.stringify(payload));
  return buildHudViewModel({
    parsed,
    delta: EMPTY_DELTA,
    state: createInitialSessionState(parsed.sessionId ?? 'ctx', 1000),
    git: GIT_STUB,
    mcpServerCount: 0,
    config: DEFAULT_HUD_CONFIG,
    cacheDir: path.join(hudHomeDir, 'cache'),
    nowMs: 2000,
  });
}

function runContextOccupancyTest(): void {
  const ws = createTempWorkspace();
  try {
    const view = evalView(
      {
        session_id: 'ctx-1',
        model: { id: 'gemini-2.5-pro', display_name: 'Gemini 2.5 Pro' },
        plan_tier: 'Google AI Pro',
        context_window: {
          total_input_tokens: 900000,
          total_output_tokens: 300000,
          context_window_size: 1000000,
          used_percentage: 99,
          current_usage: { input_tokens: 20000, output_tokens: 5000, cache_read_input_tokens: 80000 },
        },
      },
      ws.hudHomeDir,
    );
    assert.equal(view.context.usedTokens, 105000);
    assert.equal(view.context.remainingTokens, 895000);
    assert.equal(view.context.usedPercentage, 10.5);
    assert.equal(view.context.cacheHitRatioPct, 80);
    assert.equal(view.tokens.sessionTotalTokens, 1200000);
    assert.equal(view.cost.kind, 'api_equivalent_estimate');
  } finally {
    ws.cleanup();
  }
}

function runThresholdsAndPricingTest(): void {
  const ws = createTempWorkspace();
  try {
    const lvl = (used: number) =>
      evalView(
        { session_id: `lvl-${used}`, context_window: { context_window_size: 1000, current_usage: { input_tokens: used } } },
        ws.hudHomeDir,
      ).context.pressureLevel;
    assert.equal(lvl(690), 'normal');
    assert.equal(lvl(700), 'warn');
    assert.equal(lvl(850), 'high');
    assert.equal(lvl(950), 'critical');

    const unpriced = evalView(
      { session_id: 'u1', model: { id: 'Orchestrator (Carbon)', display_name: 'Orchestrator (Carbon)' }, plan_tier: 'Google AI Pro' },
      ws.hudHomeDir,
    );
    assert.equal(unpriced.cost.kind, 'none');
    assert.equal(unpriced.cost.sessionUsd, null);
  } finally {
    ws.cleanup();
  }
}

describe('context window occupancy invariant and cost modeling', () => {
  it('never substitutes cumulative session tokens for active context occupancy', runContextOccupancyTest);
  it('triggers 70%, 85%, and 95% context pressure alert levels and N/A for unpriced models', runThresholdsAndPricingTest);
});
