import { HudConfig } from '../config/schema.js';
import { HudViewModel } from '../metrics/types.js';
import {
  createPalette,
  paint,
  resolveTheme,
  sanitizeTerminalText,
  truncateAnsi,
  truncatePlainText,
  visibleWidth,
} from './ansi.js';
import {
  contextPressureColor,
  fitGroupToWidth,
  formatShortCwd,
  isAsciiMode,
  isColdStartSession,
  joinGroup,
  joinSegments,
  paintMetric,
  quotaColor,
  RenderCtx,
} from './format.js';
import { getGlyphs, resolveGlyphMode } from './glyphs.js';
import {
  formatClockDuration,
  formatSubSecondDuration,
  formatTokensCompact,
  formatUsd,
  getLabels,
} from './i18n.js';
import { buildIdentityLine } from './identity.js';
import {
  buildActivitySegments,
  buildContextTimingLine,
  buildTokenSpeedLine,
  buildToolsCostLine,
  formatCostSegment,
} from './lines.js';
import {
  buildQuotaLine,
  buildQuotaLines,
  formatQuotaPctText,
  sortQuotaBucketsByAlert,
} from './quota-line.js';

function resolveTerminalWidth(
  viewWidth: number | null,
  explicitWidth?: number,
): number {
  const candidate = explicitWidth ?? viewWidth ?? process.stdout.columns ?? 100;
  if (!Number.isFinite(candidate) || candidate <= 0) {
    return 80;
  }
  return Math.max(8, Math.floor(candidate));
}

function renderInputErrorNotice(ctx: RenderCtx): string[] {
  const { view, palette, glyphs, labels } = ctx;
  const ascii = isAsciiMode(ctx);
  const rawErr = view.parseError ? sanitizeTerminalText(view.parseError) : '';
  const detail = rawErr ? ` (${truncatePlainText(rawErr, Math.max(16, ctx.width - 28), ascii)})` : '';
  const line1 = `${paint(palette, `${palette.bold}${palette.crit}`, `${glyphs.warn} ${labels.inputErrorTitle}`)}${paint(palette, palette.muted, detail)}`;
  const line2 = paint(palette, palette.muted, labels.inputErrorHint);
  return [line1, line2];
}

function buildColdStartSummaryLines(ctx: RenderCtx): string[] {
  const { view, config, palette, labels } = ctx;
  const summaryItems: string[] = [];
  if (config.sections.context) {
    summaryItems.push(paintMetric(palette, labels.context, '--', palette.muted));
  }
  if (config.sections.quota && view.quota.buckets.length === 0) {
    summaryItems.push(paintMetric(palette, labels.quotaLabel, labels.na, palette.muted));
  }
  if (config.sections.timings) {
    const sessStr = formatClockDuration(view.timings.sessionDurationMs);
    summaryItems.push(paintMetric(palette, labels.session, sessStr, view.timings.sessionDurationMs !== null ? palette.fg : palette.muted));
  }
  const lines = [fitGroupToWidth(summaryItems, ctx.width)];
  if (config.sections.quota && view.quota.buckets.length > 0) {
    lines.push(buildQuotaLine(ctx));
  }
  return lines;
}

function renderColdStartCompact(ctx: RenderCtx): string[] {
  return [buildIdentityLine(ctx, true), ...buildColdStartSummaryLines(ctx)];
}

function formatMinimalQuotaSegment(ctx: RenderCtx): string {
  const { view, palette, glyphs, labels } = ctx;
  const bucket = view.quota.currentModelBucket ?? sortQuotaBucketsByAlert(view.quota.buckets)[0];
  if (!bucket) {
    return '';
  }
  if (bucket.disabled) {
    return paintMetric(palette, labels.quotaLabel, labels.disabled, palette.muted);
  }
  if (bucket.exhausted) {
    return paint(palette, `${palette.bold}${palette.crit}`, `${glyphs.err} ${labels.quotaLabel} ${labels.exhausted}`);
  }
  const color = quotaColor(bucket.alertLevel, palette);
  const pctText = formatQuotaPctText(bucket.remainingPct, ctx);
  const alert = bucket.alertLevel === 'critical' || bucket.alertLevel === 'warn' ? ` ${glyphs.warn}` : '';
  return paintMetric(palette, labels.quotaLabel, `${pctText}${alert}`, bucket.remainingPct !== null ? color : palette.muted);
}

function formatMinimalTimingSegment(ctx: RenderCtx): string {
  const { view, palette, labels } = ctx;
  if (view.timings.taskDurationMs !== null) {
    return paintMetric(palette, labels.task, formatClockDuration(view.timings.taskDurationMs), palette.fg);
  }
  if (view.timings.sessionDurationMs !== null) {
    return paintMetric(palette, labels.session, formatClockDuration(view.timings.sessionDurationMs), palette.fg);
  }
  return paintMetric(palette, labels.task, '--', palette.muted);
}

function renderMinimalMode(ctx: RenderCtx): string[] {
  const { view, config, palette, glyphs, labels } = ctx;
  const line1 = buildIdentityLine(ctx, false);
  const speedSeg = !config.sections.speed
    ? ''
    : view.tokens.headlineSpeedTokPerSec !== null
      ? `${paint(palette, palette.accent, glyphs.bolt)} ${paint(palette, palette.fg, `${view.tokens.headlineSpeedTokPerSec.toFixed(1)} tok/s${view.tokens.headlineSpeedKind === 'gen' ? '' : ` ${labels.effSpeed}`}`)}`
      : paint(palette, palette.muted, `${glyphs.bolt} -- tok/s`);
  const midItems: string[] = [];
  if (config.sections.context) {
    const hasPct = view.context.usedPercentage !== null;
    const pColor = contextPressureColor(view.context.pressureLevel, palette, hasPct);
    const pct = hasPct ? `${view.context.usedPercentage!.toFixed(0)}%` : '--%';
    const warn = hasPct && view.context.pressureLevel !== 'normal' ? ` ${glyphs.warn}` : '';
    midItems.push(paintMetric(palette, labels.context, `${pct}${warn}`, pColor));
  }
  if (config.sections.quota) {
    const qSeg = formatMinimalQuotaSegment(ctx);
    if (qSeg) {
      midItems.push(qSeg);
    }
  }
  const timeSeg = config.sections.timings ? formatMinimalTimingSegment(ctx) : '';
  const groups = [speedSeg, joinGroup(midItems), timeSeg].filter((g) => g.length > 0);
  const sepW = visibleWidth(glyphs.sep);
  const kept: string[] = [];
  let usedW = 0;
  for (const g of groups) {
    const addW = kept.length === 0 ? visibleWidth(g) : sepW + visibleWidth(g);
    if (kept.length > 0 && usedW + addW > ctx.width) {
      break;
    }
    kept.push(g);
    usedW += addW;
  }
  return [line1, joinSegments(kept, palette, glyphs)];
}

function buildFullWorkspaceLine(ctx: RenderCtx): string {
  const { view, config, palette, glyphs, labels } = ctx;
  const ascii = isAsciiMode(ctx);
  const sepW = visibleWidth(glyphs.sep);
  const primary: string[] = [];
  const meta: string[] = [];
  if (config.sections.cwd && view.cwd) {
    primary.push(paint(palette, palette.muted, formatShortCwd(view.cwd, ctx.width < 100 ? 28 : 48, ascii)));
  }
  if (view.conversationTitle) {
    primary.push(paint(palette, palette.fg, truncatePlainText(view.conversationTitle, ctx.width < 100 ? 24 : 36, ascii)));
  }
  if (config.sections.sessionId && view.sessionId) {
    meta.push(paintMetric(palette, labels.sidPrefix, truncatePlainText(view.sessionId, 12, ascii), palette.fg));
  }
  if (view.cycleMode) {
    meta.push(paintMetric(palette, labels.modePrefix, sanitizeTerminalText(view.cycleMode), palette.brand));
  }
  if (view.sandboxEnabled !== null) {
    meta.push(paintMetric(palette, labels.sandboxPrefix, view.sandboxEnabled ? labels.sandboxOn : labels.sandboxOff, palette.fg));
  }
  const g1 = fitGroupToWidth(primary, ctx.width);
  if (!g1) {
    return fitGroupToWidth(meta, ctx.width);
  }
  const remW = ctx.width - visibleWidth(g1) - sepW;
  const g2 = remW >= 8 ? fitGroupToWidth(meta, remW) : '';
  return joinSegments([g1, g2], palette, glyphs);
}

function buildFullTokensLine(ctx: RenderCtx): string {
  const { view, config, palette, labels } = ctx;
  if (!config.sections.tokens) {
    return '';
  }
  const t = view.tokens;
  const cacheVal = formatTokensCompact(t.turnCacheReadTokens);
  const hitSuffix =
    view.context.cacheHitRatioPct !== null ? ` (${Math.round(view.context.cacheHitRatioPct)}%)` : '';
  const cacheColor =
    view.context.cacheHitRatioPct !== null && view.context.cacheHitRatioPct >= 50
      ? palette.ok
      : t.turnCacheReadTokens !== null
        ? palette.fg
        : palette.muted;
  const items = [
    paintMetric(palette, labels.inTok, formatTokensCompact(t.turnInputTokens), t.turnInputTokens !== null ? palette.fg : palette.muted),
    paintMetric(palette, labels.outTok, formatTokensCompact(t.turnOutputTokens), t.turnOutputTokens !== null ? palette.fg : palette.muted),
    paintMetric(palette, labels.cacheRead, `${cacheVal}${hitSuffix}`, cacheColor),
  ];
  if (t.turnCacheWriteTokens !== null && (t.turnCacheWriteTokens > 0 || ctx.width >= 100)) {
    items.push(paintMetric(palette, labels.cacheWrite, formatTokensCompact(t.turnCacheWriteTokens), palette.fg));
  }
  if (t.sessionTotalTokens !== null) {
    items.push(paintMetric(palette, labels.totalTok, formatTokensCompact(t.sessionTotalTokens), palette.fg));
  }
  return fitGroupToWidth(items, ctx.width);
}

function buildFullSpeedLine(ctx: RenderCtx): string {
  const { view, config, palette, glyphs, labels } = ctx;
  if (!config.sections.speed && !config.sections.ttft) {
    return '';
  }
  const t = view.tokens;
  const fmtRate = (v: number | null) => (v !== null ? `${v.toFixed(1)} tok/s` : labels.na);
  const ttftSeg = config.sections.ttft
    ? paintMetric(palette, labels.ttft, formatSubSecondDuration(t.ttftMs), t.ttftMs !== null ? palette.accent : palette.muted)
    : '';
  const genSeg = config.sections.speed
    ? paintMetric(palette, labels.genSpeed, fmtRate(t.generationSpeedTokPerSec), t.generationSpeedTokPerSec !== null ? palette.fg : palette.muted)
    : '';
  const effSeg = config.sections.speed
    ? paintMetric(palette, labels.effSpeed, fmtRate(t.effectiveThroughputTokPerSec), t.effectiveThroughputTokPerSec !== null ? palette.accent : palette.muted)
    : '';
  const avgs = config.sections.speed
    ? [
        t.turnAvgSpeedTokPerSec !== null ? paintMetric(palette, labels.turnAvg, fmtRate(t.turnAvgSpeedTokPerSec), palette.fg) : '',
        t.rollingAvgSpeedTokPerSec !== null
          ? paintMetric(palette, `${labels.rollingAvg}(${t.rollingSampleCount})`, fmtRate(t.rollingAvgSpeedTokPerSec), palette.fg)
          : '',
        t.sessionAvgActiveTokPerSec !== null
          ? paintMetric(palette, `${labels.sessionAvg}(${labels.exclIdle})`, fmtRate(t.sessionAvgActiveTokPerSec), palette.fg)
          : '',
      ]
    : [];
  const hasStreamMetrics = t.generationSpeedTokPerSec !== null || t.ttftMs !== null;
  const primary = hasStreamMetrics ? [genSeg, ttftSeg, effSeg] : [effSeg, genSeg, ttftSeg];
  const g1 = fitGroupToWidth(primary, ctx.width);
  const remW = ctx.width - visibleWidth(g1) - visibleWidth(glyphs.sep);
  const g2 = remW >= 12 ? fitGroupToWidth(avgs, remW) : '';
  return joinSegments([g1, g2], palette, glyphs);
}

function buildFullTimingDetailLine(ctx: RenderCtx): string {
  const { view, config, palette, glyphs, labels } = ctx;
  if (!config.sections.timings) {
    return '';
  }
  const tm = view.timings;
  const stepItems = [
    paintMetric(palette, labels.lastReq, formatSubSecondDuration(tm.lastRequestDurationMs), tm.lastRequestDurationMs !== null ? palette.fg : palette.muted),
    paintMetric(palette, labels.modelGen, formatSubSecondDuration(tm.modelGenerationDurationMs), tm.modelGenerationDurationMs !== null ? palette.fg : palette.muted),
    paintMetric(palette, labels.toolTime, formatSubSecondDuration(tm.toolExecutionDurationMs), tm.toolExecutionDurationMs !== null ? palette.fg : palette.muted),
  ];
  const stateItems = [
    paintMetric(palette, labels.active, formatClockDuration(tm.agentActiveTimeMs), tm.agentActiveTimeMs !== null ? palette.ok : palette.muted),
    paintMetric(palette, labels.idle, formatClockDuration(tm.agentIdleTimeMs), tm.agentIdleTimeMs !== null ? palette.fg : palette.muted),
  ];
  const g1 = fitGroupToWidth(stepItems, ctx.width);
  const remW = ctx.width - visibleWidth(g1) - visibleWidth(glyphs.sep);
  const g2 = remW >= 10 ? fitGroupToWidth(stateItems, remW) : '';
  return joinSegments([g1, g2], palette, glyphs);
}

function buildFullActivityAndCostLines(ctx: RenderCtx): string[] {
  const { view, config, palette, glyphs, labels } = ctx;
  const { high, optional } = buildActivitySegments(ctx);
  const actItems = [...high, ...optional];
  const costItems: string[] = [];
  const mainCost = formatCostSegment(ctx);
  if (mainCost) {
    costItems.push(mainCost);
  }
  if (config.sections.cost && view.cost.kind !== 'none') {
    const c = view.cost;
    if (c.turnUsd !== null) {
      costItems.push(paintMetric(palette, labels.turnCost, formatUsd(c.turnUsd, labels.na), palette.fg));
    }
    if (c.inputUsd !== null && c.outputUsd !== null) {
      const cachePart = c.cacheUsd !== null ? `/${formatUsd(c.cacheUsd, labels.na)}` : '';
      costItems.push(paintMetric(palette, labels.costBreakdown, `${formatUsd(c.inputUsd)}/${formatUsd(c.outputUsd)}${cachePart}`, palette.fg));
    }
    if (config.debug && c.pricingSource) {
      const src = sanitizeTerminalText(c.pricingSource);
      const date = c.pricingUpdatedAt ? `@${sanitizeTerminalText(c.pricingUpdatedAt)}` : '';
      costItems.push(paint(palette, palette.muted, `${src}${date}`));
    }
  }
  const actGroup = joinGroup(actItems);
  const costGroup = joinGroup(costItems);
  const combined = joinSegments([actGroup, costGroup], palette, glyphs);
  if (combined.length > 0 && visibleWidth(combined) <= ctx.width) {
    return [combined];
  }
  return [fitGroupToWidth(actItems, ctx.width), fitGroupToWidth(costItems, ctx.width)].filter((l) => l.length > 0);
}

function renderFullMode(ctx: RenderCtx): string[] {
  if (isColdStartSession(ctx.view)) {
    return [
      buildIdentityLine(ctx, false, false),
      buildFullWorkspaceLine(ctx),
      ...buildColdStartSummaryLines(ctx),
    ];
  }
  return [
    buildIdentityLine(ctx, false, false),
    buildFullWorkspaceLine(ctx),
    buildFullTokensLine(ctx),
    buildFullSpeedLine(ctx),
    buildContextTimingLine(ctx, false),
    buildFullTimingDetailLine(ctx),
    ...buildQuotaLines(ctx, true),
    ...buildFullActivityAndCostLines(ctx),
  ];
}

export function renderHud(
  view: HudViewModel,
  config: HudConfig,
  options?: { width?: number | undefined; env?: NodeJS.ProcessEnv | undefined; nowMs?: number | undefined },
): string {
  const env = options?.env ?? process.env;
  const width = resolveTerminalWidth(view.terminalWidth, options?.width);
  const palette = createPalette(resolveTheme(config.theme, env), env);
  const glyphMode = resolveGlyphMode(config.glyphs, env);
  const glyphs = getGlyphs(glyphMode);
  const labels = getLabels(config.language);
  const nowMs = options?.nowMs ?? Date.now();
  const ctx: RenderCtx = { view, config, palette, glyphs, labels, width, nowMs };

  const rawLines = !view.validInput
    ? renderInputErrorNotice(ctx)
    : config.mode === 'minimal'
      ? renderMinimalMode(ctx)
      : config.mode === 'full'
        ? renderFullMode(ctx)
        : isColdStartSession(view)
          ? renderColdStartCompact(ctx)
          : [
              buildIdentityLine(ctx, true),
              buildTokenSpeedLine(ctx),
              buildContextTimingLine(ctx),
              buildQuotaLine(ctx),
              buildToolsCostLine(ctx),
            ];

  const asciiFallback = glyphMode === 'ascii';
  return rawLines
    .filter((line) => line.trim().length > 0)
    .map((line) => truncateAnsi(line, width, asciiFallback))
    .join('\n');
}
