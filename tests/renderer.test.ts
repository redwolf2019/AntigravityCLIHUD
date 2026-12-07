import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_HUD_CONFIG, HudConfig } from '../src/config/schema.js';
import { HudViewModel } from '../src/metrics/types.js';
import {
  createPalette,
  resolveTheme,
  sanitizeTerminalText,
  truncateAnsi,
  visibleWidth,
} from '../src/renderer/ansi.js';
import { resolveGlyphMode } from '../src/renderer/glyphs.js';
import { renderHud } from '../src/renderer/render.js';
import { renderTerminalTitle } from '../src/renderer/title.js';
import { stripAnsi } from './helpers.js';

const SAMPLE_TOKENS: HudViewModel['tokens'] = {
  turnInputTokens: 12800,
  turnOutputTokens: 4200,
  turnCacheReadTokens: 64000,
  turnCacheWriteTokens: 0,
  sessionTotalTokens: 210000,
  ttftMs: 820,
  generationSpeedTokPerSec: 58.6,
  effectiveThroughputTokPerSec: 46.2,
  turnAvgSpeedTokPerSec: 48.0,
  rollingAvgSpeedTokPerSec: 52.1,
  rollingWindowSize: 5,
  rollingSampleCount: 3,
  sessionAvgActiveTokPerSec: 50.4,
  headlineSpeedTokPerSec: 58.6,
  headlineSpeedKind: 'gen',
  speedSource: 'exact_stream',
  lastStepDurationMs: 2500,
};

function makeSampleView(overrides?: Partial<HudViewModel>): HudViewModel {
  return {
    validInput: true,
    parseError: null,
    cliVersion: '1.5.9',
    sessionId: null,
    conversationTitle: 'Observe session',
    agentName: null,
    vimMode: null,
    provider: 'Google',
    modelDisplayName: 'Gemini 4 Carbon Extra Long Model Variant Name',
    effort: 'High',
    planTier: 'Google AI Pro',
    email: null,
    cwd: '/Users/dev/project',
    git: { isRepo: true, repoRoot: '/Users/dev/project', projectName: 'project', branch: 'feat/obs', dirty: true, detached: false },
    cycleMode: 'auto',
    sandboxEnabled: false,
    terminalWidth: 100,
    tokens: SAMPLE_TOKENS,
    context: { windowSize: 1048576, usedTokens: 128000, remainingTokens: 920576, usedPercentage: 12.2, cacheHitRatioPct: 83.3, pressureLevel: 'normal', exceeds200k: false },
    timings: { sessionDurationMs: 5025000, taskDurationMs: 155000, lastRequestDurationMs: 2500, modelGenerationDurationMs: 12000, toolExecutionDurationMs: 8000, agentActiveTimeMs: 20000, agentIdleTimeMs: 5005000 },
    quota: {
      source: 'native',
      updatedAtMs: 1000,
      buckets: [
        { id: 'gemini-5h', label: '5h', groupName: 'Gemini', providerFamily: 'google', windowKind: '5h', windowLabel: '5h', remainingPct: 74, remainingAmount: null, limitAmount: null, resetTimeIso: null, resetInSeconds: 8100, disabled: false, exhausted: false, alertLevel: 'ok' },
        { id: 'gemini-weekly', label: 'Weekly', groupName: 'Gemini', providerFamily: 'google', windowKind: 'weekly', windowLabel: 'Weekly', remainingPct: 82, remainingAmount: null, limitAmount: null, resetTimeIso: null, resetInSeconds: 360000, disabled: false, exhausted: false, alertLevel: 'ok' },
      ],
      currentModelBucket: null,
      highestAlert: 'ok',
    },
    cost: { turnUsd: 0.11, sessionUsd: 0.42, cumulativeUsd: 0.42, inputUsd: 0.2, outputUsd: 0.18, cacheUsd: 0.04, kind: 'api_equivalent_estimate', pricingSource: 'Antigravity CLI native', pricingUpdatedAt: null },
    activity: { state: 'working', toolConfirmationPending: false, pendingInputCount: 0, artifactCount: 0, subagentCount: 2, runningSubagentCount: 1, subagents: [], toolCalls: 28, toolSuccesses: 27, toolFailures: 1, currentTool: 'run_command', mcpServerCount: 3, backgroundTaskCount: 1 },
    ...overrides,
  };
}

function testSanitizationWidthsAndEnv(): void {
  const evil = 'main\x1b[2J\x1b]0;PWNED\x07\u202e\nnext';
  assert.equal(sanitizeTerminalText(evil), 'main next');
  assert.equal(visibleWidth('\x1b[92m中文⚡\x1b[0m'), 6);
  assert.equal(visibleWidth('⚠️'), 2);
  assert.equal(visibleWidth('👨‍👩‍👧'), 2);
  assert.equal(visibleWidth('👍🏽'), 2);
  assert.equal(visibleWidth('✨'), 2);
  assert.equal(visibleWidth('\u200d'), 0);
  assert.equal(visibleWidth('\ufe0f'), 0);
  assert.equal(visibleWidth('a\u200Bb\u202ec'), 3);
  const truncated = truncateAnsi('\x1b[96mHello World Wide\x1b[0m', 10);
  assert.ok(visibleWidth(truncated) <= 10);
  assert.ok(truncated.endsWith('\x1b[0m'));
  assert.equal(resolveTheme('auto', { COLORFGBG: '15;8' }), 'dark');
  assert.equal(resolveTheme('auto', { COLORFGBG: '15;16' }), 'dark');
  assert.equal(resolveTheme('auto', { COLORFGBG: '15;232' }), 'dark');
  assert.equal(resolveTheme('dark', { FORCE_COLOR: '0', TERM: 'xterm-256color' }), 'mono');
  assert.equal(resolveGlyphMode('auto', { LC_ALL: 'C', LANG: 'en_US.UTF-8' }), 'ascii');
  const narrow = renderHud(makeSampleView(), DEFAULT_HUD_CONFIG, { width: 16, env: { NO_COLOR: '1' } });
  for (const line of narrow.split('\n')) {
    assert.ok(visibleWidth(line) <= 16);
  }
}

function testAdaptiveTerminalWidths(): void {
  const view = makeSampleView();
  for (const width of [40, 62, 80, 100, 145]) {
    for (const mode of ['minimal', 'compact', 'full'] as const) {
      const cfg: HudConfig = { ...DEFAULT_HUD_CONFIG, mode };
      const rendered = renderHud(view, cfg, { width, env: { LANG: 'en_US.UTF-8' } });
      const lines = rendered.split('\n');
      assert.ok(lines.length >= 2);
      for (const line of lines) {
        assert.ok(visibleWidth(line) <= width, `Overflow at width=${width} mode=${mode}: ${stripAnsi(line)}`);
      }
    }
  }
}

function testI18nAsciiAndThemes(): void {
  const view = makeSampleView();
  const zhOut = renderHud(view, { ...DEFAULT_HUD_CONFIG, language: 'zh', glyphs: 'ascii', theme: 'auto' }, {
    width: 110,
    env: { NO_COLOR: '1', LANG: 'C' },
  });
  assert.equal(zhOut, stripAnsi(zhOut));
  assert.equal(zhOut.includes('…'), false);
  assert.equal(zhOut.includes('·'), false);
  assert.match(zhOut, /工作中/);
  assert.match(zhOut, /上下文/);
  assert.match(zhOut, /等效API/);
  assert.match(zhOut, /剩74% rst 2h15m/);
  assert.match(zhOut, /后台 1/);
  const lightPalette = createPalette('light', { COLORTERM: 'truecolor' });
  assert.equal(lightPalette.warn, '\x1b[38;5;130m');
  const light16 = createPalette('light', { FORCE_COLOR: '1' });
  assert.equal(light16.warn, '\x1b[1;33m');
  const lightOut = renderHud(view, { ...DEFAULT_HUD_CONFIG, theme: 'light' }, { width: 100, env: { COLORFGBG: '0;15', COLORTERM: 'truecolor' } });
  assert.ok(lightOut.includes('\x1b[30m') || lightOut.includes('\x1b[34m'));
}

function testL1IdentityAnchorAndQuietCockpit(): void {
  const stress = makeSampleView({
    git: { isRepo: true, repoRoot: '/a/b/c', projectName: 'my-repo', branch: 'hotfix/INC-94821-super-long-branch-name', dirty: true, detached: true },
    activity: { ...makeSampleView().activity, toolConfirmationPending: true, currentTool: 'execute_sql', toolFailures: 0 },
    cost: { ...makeSampleView().cost, sessionUsd: 3.18 },
  });
  for (const width of [60, 80, 100, 120, 160]) {
    const out = stripAnsi(renderHud(stress, { ...DEFAULT_HUD_CONFIG, language: 'zh' }, { width, env: { NO_COLOR: '1' } }));
    const firstLine = out.split('\n')[0] ?? '';
    assert.ok(firstLine.startsWith('⚠ 待审批'), `Approval badge missing at width=${width}: ${firstLine}`);
    if (width >= 80) {
      assert.match(firstLine, /my-repo/);
    }
  }
  const narrowAscii = stripAnsi(renderHud(stress, { ...DEFAULT_HUD_CONFIG, glyphs: 'ascii' }, { width: 45, env: { NO_COLOR: '1' } })).split('\n')[0] ?? '';
  assert.match(narrowAscii, /\*/);
  const normalActive = makeSampleView({
    git: { ...makeSampleView().git, dirty: false },
    activity: { ...makeSampleView().activity, toolFailures: 0 },
  });
  const colored = renderHud(normalActive, { ...DEFAULT_HUD_CONFIG, theme: 'dark' }, { width: 110, env: { TERM: 'xterm-256color' } });
  assert.equal(colored.includes('\x1b[93m'), false);
  assert.equal(stripAnsi(colored).includes('Errors 0'), false);
}

function testQuotaPriorityOverflowMinimalAndCostReserve(): void {
  const nowMs = 1_700_000_180_000;
  const g5h = { id: 'g-5h', label: '5h', groupName: 'Gemini', providerFamily: 'google' as const, windowKind: '5h' as const, windowLabel: '5h', remainingPct: 4, remainingAmount: null, limitAmount: null, resetTimeIso: null, resetInSeconds: 2340, disabled: false, exhausted: false, alertLevel: 'critical' as const };
  const c5h = { id: 'c-5h', label: '5h', groupName: 'Claude', providerFamily: 'claude_gpt' as const, windowKind: '5h' as const, windowLabel: '5h', remainingPct: 0, remainingAmount: null, limitAmount: null, resetTimeIso: null, resetInSeconds: 5100, disabled: false, exhausted: true, alertLevel: 'exhausted' as const };
  const cWk = { id: 'c-wk', label: 'Weekly', groupName: 'Claude', providerFamily: 'claude_gpt' as const, windowKind: 'weekly' as const, windowLabel: 'Weekly', remainingPct: 55, remainingAmount: null, limitAmount: null, resetTimeIso: null, resetInSeconds: 180000, disabled: false, exhausted: false, alertLevel: 'ok' as const };
  const critical = makeSampleView({
    context: { windowSize: 200000, usedTokens: 190000, remainingTokens: 10000, usedPercentage: 95, cacheHitRatioPct: 50, pressureLevel: 'critical', exceeds200k: false },
    quota: { source: 'cache', updatedAtMs: nowMs - 180_000, buckets: [c5h, g5h, cWk], currentModelBucket: g5h, highestAlert: 'exhausted' },
  });
  const w60 = stripAnsi(renderHud(critical, { ...DEFAULT_HUD_CONFIG, language: 'zh' }, { width: 60, env: { NO_COLOR: '1' }, nowMs }));
  assert.match(w60, /\[█████░\] 95\.0%/);
  assert.match(w60, /Google 5h \[█░░░░\] 剩4% ⚠ ↻ 39m │ \+2\(1!\)/);
  const w100 = stripAnsi(renderHud(critical, { ...DEFAULT_HUD_CONFIG, language: 'zh' }, { width: 100, env: { NO_COLOR: '1' }, nowMs }));
  assert.match(w100, /\(缓存 3m\)/);
  assert.match(w100, /↻ 1h25m/);
  const w40 = stripAnsi(renderHud(critical, DEFAULT_HUD_CONFIG, { width: 40, env: { NO_COLOR: '1' }, nowMs }));
  assert.match(w40, /\+2\(1!\)/);

  const disabledMin = stripAnsi(
    renderHud(
      makeSampleView({
        quota: {
          source: 'native',
          updatedAtMs: nowMs,
          buckets: [{ ...g5h, disabled: true, alertLevel: 'disabled', remainingPct: null }],
          currentModelBucket: { ...g5h, disabled: true, alertLevel: 'disabled', remainingPct: null },
          highestAlert: 'ok',
        },
      }),
      { ...DEFAULT_HUD_CONFIG, mode: 'minimal' },
      { width: 80, env: { NO_COLOR: '1' } },
    ),
  );
  assert.match(disabledMin, /Quota Disabled/);

  const costOnlyCfg: HudConfig = {
    ...DEFAULT_HUD_CONFIG,
    sections: { ...DEFAULT_HUD_CONFIG.sections, tools: false, agents: true, cost: true },
  };
  const narrowCost = stripAnsi(renderHud(makeSampleView(), costOnlyCfg, { width: 24, env: { NO_COLOR: '1' } }));
  assert.match(narrowCost, /Est\. Cost \$0\.42/);
}

function testFullDedupeColdStartAndParseError(): void {
  const fullView = makeSampleView({ sessionId: 'sess-12345678' });
  const fullCfg: HudConfig = {
    ...DEFAULT_HUD_CONFIG,
    mode: 'full',
    sections: { ...DEFAULT_HUD_CONFIG.sections, sessionId: true },
  };
  const full160 = stripAnsi(renderHud(fullView, fullCfg, { width: 160, env: { NO_COLOR: '1' } }));
  assert.equal((full160.match(/Req 2\.50s/g) ?? []).length, 1);
  assert.equal((full160.match(/sess-123/g) ?? []).length, 1);
  assert.equal(full160.includes('Antigravity CLI native'), false);

  const cold = makeSampleView({
    tokens: { ...SAMPLE_TOKENS, turnInputTokens: null, turnOutputTokens: null, turnCacheReadTokens: null, turnCacheWriteTokens: null, sessionTotalTokens: null, ttftMs: null, generationSpeedTokPerSec: null, effectiveThroughputTokPerSec: null, turnAvgSpeedTokPerSec: null, rollingAvgSpeedTokPerSec: null, sessionAvgActiveTokPerSec: null, headlineSpeedTokPerSec: null, headlineSpeedKind: 'none' },
    context: { windowSize: null, usedTokens: null, remainingTokens: null, usedPercentage: null, cacheHitRatioPct: null, pressureLevel: 'normal', exceeds200k: false },
    timings: { ...makeSampleView().timings, taskDurationMs: null, sessionDurationMs: 12000 },
    quota: { source: 'none', updatedAtMs: null, buckets: [], currentModelBucket: null, highestAlert: 'ok' },
    cost: { turnUsd: null, sessionUsd: null, cumulativeUsd: null, inputUsd: null, outputUsd: null, cacheUsd: null, kind: 'none', pricingSource: null, pricingUpdatedAt: null },
    activity: { state: 'idle', toolConfirmationPending: false, pendingInputCount: 0, artifactCount: 0, subagentCount: 0, runningSubagentCount: 0, subagents: [], toolCalls: 0, toolSuccesses: 0, toolFailures: 0, currentTool: null, mcpServerCount: 0, backgroundTaskCount: 0 },
  });
  assert.equal(stripAnsi(renderHud(cold, { ...DEFAULT_HUD_CONFIG, language: 'zh' }, { width: 100, env: { NO_COLOR: '1' } })).split('\n').length, 2);
  assert.ok(stripAnsi(renderHud(cold, { ...DEFAULT_HUD_CONFIG, mode: 'full', language: 'zh' }, { width: 100, env: { NO_COLOR: '1' } })).split('\n').length <= 4);
  assert.match(stripAnsi(renderHud(cold, { ...DEFAULT_HUD_CONFIG, mode: 'minimal', language: 'zh' }, { width: 100, env: { NO_COLOR: '1' } })), /会话 00:12/);

  const invalid = makeSampleView({ validInput: false, parseError: 'Unexpected JSON token\x1b[31m' });
  const errOut = stripAnsi(renderHud(invalid, { ...DEFAULT_HUD_CONFIG, language: 'zh' }, { width: 100, env: { NO_COLOR: '1' } }));
  assert.match(errOut, /HUD 输入解析异常/);
  assert.match(errOut, /doctor/);
}

function testOfficialFieldsAndTerminalTitle(): void {
  const noTtft = makeSampleView({
    agentName: 'reviewer',
    vimMode: 'NORMAL',
    tokens: { ...SAMPLE_TOKENS, ttftMs: null, generationSpeedTokPerSec: null, headlineSpeedKind: 'eff' },
    context: { windowSize: 1048576, usedTokens: 250000, remainingTokens: 798576, usedPercentage: 23.8, cacheHitRatioPct: 80, pressureLevel: 'normal', exceeds200k: true },
    activity: { ...makeSampleView().activity, toolConfirmationPending: true, pendingInputCount: 2, artifactCount: 3 },
  });
  const out = stripAnsi(renderHud(noTtft, DEFAULT_HUD_CONFIG, { width: 130, env: { NO_COLOR: '1' } }));
  assert.equal(out.includes('TTFT'), false);
  assert.match(out, /Approve\?/);
  assert.match(out, /@reviewer/);
  assert.match(out, /\[NORMAL\]/);
  assert.match(out, />200K/);
  assert.match(out, /Queued 2/);
  assert.match(out, /Artifacts 3/);

  const titleInput = {
    projectName: `proj-🚀-${'a'.repeat(30)}`,
    modelDisplayName: noTtft.modelDisplayName,
    usedPercentage: noTtft.context.usedPercentage,
    state: noTtft.activity.state,
    toolConfirmationPending: noTtft.activity.toolConfirmationPending,
    pendingInputCount: noTtft.activity.pendingInputCount,
  };
  const enTitle = renderTerminalTitle(titleInput, 'en');
  assert.equal(enTitle, stripAnsi(enTitle));
  assert.equal(enTitle.includes('\n'), false);
  assert.match(enTitle, /\[! Approve\?\]/);
  assert.match(enTitle, /\+2Q/);
  const zhTitle = renderTerminalTitle(titleInput, 'zh');
  assert.match(zhTitle, /\+2排队/);
  const asciiTitle = renderTerminalTitle({ ...titleInput, projectName: `proj-${'a'.repeat(30)}` }, 'en', true);
  assert.equal(asciiTitle.includes('·'), false);
  assert.equal(asciiTitle.includes('…'), false);
}

describe('terminal renderer, ANSI width, modes, themes, and sanitization', () => {
  it('strips ANSI/Bidi injection sequences and handles grapheme/BMP emoji widths and env precedence', testSanitizationWidthsAndEnv);
  it('clamps every rendered line to width across 40..145 columns and all modes', testAdaptiveTerminalWidths);
  it('supports Chinese i18n, strict ASCII fallback, light 16/256 theme contrast, and NO_COLOR mode', testI18nAsciiAndThemes);
  it('anchors L1 state and repo/branch with surplus backfill and quiet cockpit color discipline', testL1IdentityAnchorAndQuietCockpit);
  it('prioritizes active model quota, explicit countdowns, cache age, narrow overflow, and cost reserve', testQuotaPriorityOverflowMinimalAndCostReserve);
  it('deduplicates full-mode fields, collapses cold starts, and renders explicit parseError diagnostics', testFullDedupeColdStartAndParseError);
  it('hides unavailable TTFT in compact mode and renders localized plain/ASCII terminal titles', testOfficialFieldsAndTerminalTitle);
});
