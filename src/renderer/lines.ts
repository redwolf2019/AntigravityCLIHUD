import { paint, visibleWidth } from './ansi.js';
import {
  contextPressureColor,
  fitGroupToWidth,
  INTRA_GROUP_GAP,
  joinGroup,
  joinSegments,
  paintMetric,
  RenderCtx,
} from './format.js';
import { renderProgressBar } from './glyphs.js';
import {
  formatClockDuration,
  formatSubSecondDuration,
  formatTokensCompact,
  formatUsd,
} from './i18n.js';

function buildSpeedGroupItems(ctx: RenderCtx): string[] {
  const { view, config, palette, glyphs, labels } = ctx;
  const items: string[] = [];

  if (config.sections.speed) {
    const tok = view.tokens;
    if (tok.headlineSpeedTokPerSec !== null) {
      const tag = tok.headlineSpeedKind === 'gen' ? '' : ` ${labels.effSpeed}`;
      const val = `${tok.headlineSpeedTokPerSec.toFixed(1)} tok/s${tag}`;
      items.push(`${paint(palette, palette.accent, glyphs.bolt)} ${paint(palette, palette.fg, val)}`);
    } else {
      items.push(paint(palette, palette.muted, `${glyphs.bolt} -- tok/s`));
    }
  }
  if (config.sections.ttft && view.tokens.ttftMs !== null) {
    items.push(paintMetric(palette, labels.ttft, formatSubSecondDuration(view.tokens.ttftMs), palette.accent));
  }
  if (config.sections.speed && ctx.width > 120 && view.tokens.rollingAvgSpeedTokPerSec !== null) {
    items.push(
      paintMetric(
        palette,
        `${labels.rollingAvg}(${view.tokens.rollingSampleCount})`,
        `${view.tokens.rollingAvgSpeedTokPerSec.toFixed(1)} tok/s`,
        palette.fg,
      ),
    );
  }
  return items;
}

function buildTokenGroupItems(ctx: RenderCtx): string[] {
  const { view, config, palette, labels } = ctx;
  if (!config.sections.tokens) {
    return [];
  }
  const items: string[] = [
    paintMetric(palette, labels.inTok, formatTokensCompact(view.tokens.turnInputTokens), view.tokens.turnInputTokens !== null ? palette.fg : palette.muted),
    paintMetric(palette, labels.outTok, formatTokensCompact(view.tokens.turnOutputTokens), view.tokens.turnOutputTokens !== null ? palette.fg : palette.muted),
  ];

  if (ctx.width >= 80) {
    if (view.context.cacheHitRatioPct !== null) {
      const ratio = Math.round(view.context.cacheHitRatioPct);
      items.push(paintMetric(palette, labels.cacheHit, `${ratio}%`, ratio >= 50 ? palette.ok : palette.fg));
    } else if (view.tokens.turnCacheReadTokens !== null) {
      items.push(paintMetric(palette, labels.cacheRead, formatTokensCompact(view.tokens.turnCacheReadTokens), palette.fg));
    } else {
      items.push(paintMetric(palette, labels.cacheRead, '--', palette.muted));
    }
  }
  if (ctx.width > 120 && view.tokens.sessionTotalTokens !== null) {
    items.push(paintMetric(palette, labels.totalTok, formatTokensCompact(view.tokens.sessionTotalTokens), palette.fg));
  }
  return items;
}

export function buildTokenSpeedLine(ctx: RenderCtx): string {
  const sepW = visibleWidth(ctx.glyphs.sep);
  const speedItems = buildSpeedGroupItems(ctx);
  const tokenItems = buildTokenGroupItems(ctx);
  const speedGroup = fitGroupToWidth(speedItems, ctx.width);
  if (tokenItems.length === 0) {
    return speedGroup;
  }
  if (!speedGroup) {
    return fitGroupToWidth(tokenItems, ctx.width);
  }
  const remW = ctx.width - visibleWidth(speedGroup) - sepW;
  const tokenGroup = remW >= 8 ? fitGroupToWidth(tokenItems, remW) : '';
  return joinSegments([speedGroup, tokenGroup], ctx.palette, ctx.glyphs);
}

export function buildContextSegment(ctx: RenderCtx): string {
  const { view, palette, glyphs, labels } = ctx;
  const c = view.context;
  const hasPct = c.usedPercentage !== null;
  const pColor = contextPressureColor(c.pressureLevel, palette, hasPct);
  const barCells = ctx.width < 80 ? 6 : ctx.width > 120 ? 12 : 10;
  const used = formatTokensCompact(c.usedTokens);
  const total = formatTokensCompact(c.windowSize);
  const ratioColor = c.usedTokens !== null || c.windowSize !== null ? palette.fg : palette.muted;
  const pctStr = hasPct ? `${c.usedPercentage!.toFixed(1)}%` : '--%';
  const bar = renderProgressBar(c.usedPercentage, barCells, glyphs, palette, pColor);
  const warnBadge =
    hasPct && c.pressureLevel !== 'normal' ? ` ${paint(palette, pColor, glyphs.warn)}` : '';
  const base = `${paintMetric(palette, labels.context, `${used}/${total}`, ratioColor)} ${bar} ${paint(palette, pColor, pctStr)}${warnBadge}`;
  if (c.exceeds200k) {
    const over200k = ` ${paint(palette, palette.warn, labels.over200k)}`;
    if (visibleWidth(base) + visibleWidth(over200k) <= ctx.width) {
      return `${base}${over200k}`;
    }
  }
  return base;
}

export function buildContextTimingLine(ctx: RenderCtx, includeLastReq = true): string {
  const { view, config, palette, glyphs, labels } = ctx;
  const sepW = visibleWidth(glyphs.sep);
  const contextGroup = config.sections.context ? buildContextSegment(ctx) : '';
  const timingItems: string[] = [];

  if (config.sections.timings) {
    const taskStr = formatClockDuration(view.timings.taskDurationMs);
    timingItems.push(paintMetric(palette, labels.task, taskStr, view.timings.taskDurationMs !== null ? palette.fg : palette.muted));
    if (ctx.width >= 76) {
      const sessStr = formatClockDuration(view.timings.sessionDurationMs);
      timingItems.push(paintMetric(palette, labels.session, sessStr, view.timings.sessionDurationMs !== null ? palette.fg : palette.muted));
    }
    if (includeLastReq && ctx.width > 120 && view.timings.lastRequestDurationMs !== null) {
      timingItems.push(paintMetric(palette, labels.lastReq, formatSubSecondDuration(view.timings.lastRequestDurationMs), palette.fg));
    }
  }
  if (!contextGroup) {
    return fitGroupToWidth(timingItems, ctx.width);
  }
  const remW = ctx.width - visibleWidth(contextGroup) - sepW;
  const timingGroup = remW >= 8 ? fitGroupToWidth(timingItems, remW) : '';
  return joinSegments([contextGroup, timingGroup], palette, glyphs);
}

export function formatCostSegment(ctx: RenderCtx): string {
  const { view, config, palette, labels } = ctx;
  if (!config.sections.cost) {
    return '';
  }
  const costLabel =
    view.cost.kind === 'api_equivalent_estimate'
      ? labels.costEst
      : view.cost.kind === 'native_billed'
        ? labels.costBilled
        : labels.cost;
  const costVal = formatUsd(view.cost.sessionUsd, labels.na);
  const valColor = view.cost.kind === 'none' || view.cost.sessionUsd === null ? palette.muted : palette.fg;
  return paintMetric(palette, costLabel, costVal, valColor);
}

export function buildActivitySegments(ctx: RenderCtx): {
  high: string[];
  optional: string[];
} {
  const { view, config, palette, glyphs, labels } = ctx;
  const high: string[] = [];
  const optional: string[] = [];

  if (config.sections.tools) {
    const callsColor = view.activity.toolCalls > 0 ? palette.fg : palette.muted;
    high.push(paintMetric(palette, labels.tools, String(view.activity.toolCalls), callsColor));
    if (view.activity.toolFailures > 0) {
      high.push(
        paint(palette, `${palette.bold}${palette.crit}`, `${glyphs.err} ${labels.errors} ${view.activity.toolFailures}`),
      );
    }
  }
  if (view.activity.pendingInputCount > 0) {
    high.push(paint(palette, palette.warn, `${glyphs.warn} ${labels.queued} ${view.activity.pendingInputCount}`));
  }
  if (config.sections.agents && view.activity.subagentCount > 0) {
    const runSuffix =
      view.activity.runningSubagentCount > 0 && ctx.width >= 90
        ? `(${view.activity.runningSubagentCount}${labels.runningTag})`
        : '';
    optional.push(paintMetric(palette, labels.agents, `${view.activity.subagentCount}${runSuffix}`, palette.fg));
  }
  if (config.sections.mcp && ctx.width >= 80 && view.activity.mcpServerCount > 0) {
    optional.push(paintMetric(palette, labels.mcp, String(view.activity.mcpServerCount), palette.fg));
  }
  if (config.sections.tasks && ctx.width >= 95 && view.activity.backgroundTaskCount > 0) {
    optional.push(paintMetric(palette, labels.tasks, String(view.activity.backgroundTaskCount), palette.accent));
  }
  if (view.activity.artifactCount > 0 && ctx.width >= 105) {
    optional.push(paintMetric(palette, labels.artifacts, String(view.activity.artifactCount), palette.fg));
  }
  return { high, optional };
}

export function buildToolsCostLine(ctx: RenderCtx): string {
  const sepW = visibleWidth(ctx.glyphs.sep);
  const gapW = INTRA_GROUP_GAP.length;
  const { high, optional } = buildActivitySegments(ctx);
  const costSeg = formatCostSegment(ctx);
  const costWithSep = costSeg ? sepW + visibleWidth(costSeg) : 0;

  const keptAct = [...high];
  let actW =
    keptAct.reduce((sum, s) => sum + visibleWidth(s), 0) + gapW * Math.max(0, keptAct.length - 1);

  for (const seg of optional) {
    const addW = (keptAct.length > 0 ? gapW : 0) + visibleWidth(seg);
    if (actW + addW + costWithSep > ctx.width) {
      continue;
    }
    keptAct.push(seg);
    actW += addW;
  }
  const actGroup = joinGroup(keptAct);
  if (!actGroup) {
    return costSeg;
  }
  if (costSeg && actW + costWithSep <= ctx.width) {
    return joinSegments([actGroup, costSeg], ctx.palette, ctx.glyphs);
  }
  return actGroup;
}
