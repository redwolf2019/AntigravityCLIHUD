import {
  paint,
  sanitizeTerminalText,
  truncatePlainText,
  visibleWidth,
} from './ansi.js';
import {
  formatAccountLabel,
  formatShortCwd,
  INTRA_GROUP_GAP,
  isAsciiMode,
  joinGroup,
  joinSegments,
  RenderCtx,
} from './format.js';

interface OptionalCandidate {
  primary: string;
  fallback?: string;
}

function stateColor(ctx: RenderCtx): string {
  const st = ctx.view.activity.state;
  if (st === 'error') {
    return ctx.palette.crit;
  }
  if (st === 'thinking' || st === 'working' || st === 'tool_use') {
    return ctx.palette.ok;
  }
  if (st === 'reviewing' || st === 'authenticating') {
    return ctx.palette.warn;
  }
  return ctx.palette.muted;
}

function formatStateBadge(ctx: RenderCtx, allowToolNote: boolean): string {
  const ascii = isAsciiMode(ctx);
  if (ctx.view.activity.toolConfirmationPending) {
    const tool =
      allowToolNote && ctx.view.activity.currentTool
        ? `(${truncatePlainText(ctx.view.activity.currentTool, 14, ascii)})`
        : '';
    return paint(
      ctx.palette,
      `${ctx.palette.bold}${ctx.palette.crit}`,
      `${ctx.glyphs.warn} ${ctx.labels.approvePending}${tool}`,
    );
  }
  const st = ctx.view.activity.state;
  const label = ctx.labels.agentStates[st];
  const color = stateColor(ctx);
  const icon =
    st === 'error'
      ? ctx.glyphs.err
      : st === 'thinking' || st === 'working' || st === 'tool_use'
        ? ctx.glyphs.dot
        : ctx.glyphs.halfDot;
  const toolNote =
    allowToolNote && st === 'tool_use' && ctx.view.activity.currentTool
      ? `(${truncatePlainText(ctx.view.activity.currentTool, 16, ascii)})`
      : '';
  return paint(ctx.palette, color, `${icon} ${label}${toolNote}`);
}

function formatModelSegment(ctx: RenderCtx, maxCols: number): string {
  if (!ctx.config.sections.model || maxCols <= 0) {
    return '';
  }
  const ascii = isAsciiMode(ctx);
  const effort =
    ctx.config.sections.effort && ctx.view.effort
      ? ` ${sanitizeTerminalText(ctx.view.effort)}`
      : '';
  const effortW = visibleWidth(effort);
  if (effortW > 0 && maxCols - effortW >= 6) {
    const modelName = truncatePlainText(ctx.view.modelDisplayName, maxCols - effortW, ascii);
    return paint(ctx.palette, `${ctx.palette.bold}${ctx.palette.fg}`, `${modelName}${effort}`);
  }
  const modelName = truncatePlainText(ctx.view.modelDisplayName, maxCols, ascii);
  return paint(ctx.palette, `${ctx.palette.bold}${ctx.palette.fg}`, modelName);
}

function formatGitSegment(ctx: RenderCtx, maxCols: number, includeProject: boolean): string {
  const { view, config, palette, glyphs, labels } = ctx;
  if (!config.sections.git || maxCols <= 0) {
    return '';
  }
  const ascii = isAsciiMode(ctx);
  if (view.git.isRepo && view.git.branch) {
    const dirty = view.git.dirty ? paint(palette, palette.warn, labels.dirtyFlag) : '';
    const dirtyW = view.git.dirty ? visibleWidth(labels.dirtyFlag) : 0;
    const prefix = `${glyphs.branch}${view.git.detached ? '@' : ''}`;
    const prefixW = visibleWidth(prefix);
    const projName = includeProject && view.git.projectName ? sanitizeTerminalText(view.git.projectName) : '';
    const projBudget = projName ? Math.min(18, Math.floor((maxCols - prefixW - dirtyW - 1) * 0.45)) : 0;

    if (projName && projBudget >= 4 && maxCols - projBudget - 1 - prefixW - dirtyW >= 6) {
      const projText = truncatePlainText(projName, projBudget, ascii);
      const branchBudget = Math.max(1, maxCols - visibleWidth(projText) - 1 - prefixW - dirtyW);
      const branchText = truncatePlainText(view.git.branch, branchBudget, ascii);
      return `${paint(palette, palette.fg, projText)} ${paint(palette, palette.accent, `${prefix}${branchText}`)}${dirty}`;
    }
    const branchBudget = Math.max(1, maxCols - prefixW - dirtyW);
    const branchText = truncatePlainText(view.git.branch, branchBudget, ascii);
    return `${paint(palette, palette.accent, `${prefix}${branchText}`)}${dirty}`;
  }
  if (view.git.projectName) {
    return paint(palette, palette.accent, truncatePlainText(view.git.projectName, maxCols, ascii));
  }
  return '';
}

function measureCore(stateSeg: string, modelSeg: string, gitSeg: string, sepW: number): number {
  const idGroup = joinGroup([modelSeg, gitSeg]);
  const groups = [stateSeg, idGroup].filter((s) => s.length > 0);
  return groups.reduce((sum, g) => sum + visibleWidth(g), 0) + sepW * Math.max(0, groups.length - 1);
}

function buildCoreGroups(ctx: RenderCtx): { stateSeg: string; idGroup: string; usedW: number } {
  const sepW = visibleWidth(ctx.glyphs.sep);
  const gapW = INTRA_GROUP_GAP.length;
  let stateSeg = formatStateBadge(ctx, ctx.width >= 76);
  if (visibleWidth(stateSeg) > Math.floor(ctx.width * 0.48)) {
    stateSeg = formatStateBadge(ctx, false);
  }
  let modelMax = ctx.width < 80 ? 22 : ctx.width > 120 ? 36 : 28;
  let gitMax = ctx.width < 80 ? 22 : ctx.width > 120 ? 38 : 32;
  let modelSeg = formatModelSegment(ctx, modelMax);
  let gitSeg = formatGitSegment(ctx, gitMax, true);
  let usedW = measureCore(stateSeg, modelSeg, gitSeg, sepW);

  if (usedW > ctx.width) {
    const idAvailable = Math.max(8, ctx.width - visibleWidth(stateSeg) - sepW);
    const hasBoth = Boolean(modelSeg && gitSeg);
    const innerAvail = hasBoth ? Math.max(6, idAvailable - gapW) : idAvailable;
    modelMax = hasBoth ? Math.max(6, Math.floor(innerAvail * 0.52)) : innerAvail;
    gitMax = Math.max(6, innerAvail - modelMax);
    modelSeg = formatModelSegment(ctx, modelMax);
    gitSeg = formatGitSegment(ctx, gitMax, gitMax >= 20);
    usedW = measureCore(stateSeg, modelSeg, gitSeg, sepW);
  } else if (usedW < ctx.width && ctx.width < 80) {
    const withTool = formatStateBadge(ctx, true);
    if (visibleWidth(withTool) > visibleWidth(stateSeg) && measureCore(withTool, modelSeg, gitSeg, sepW) <= ctx.width) {
      stateSeg = withTool;
      usedW = measureCore(stateSeg, modelSeg, gitSeg, sepW);
    }
    const spare = ctx.width - usedW;
    if (spare >= 4) {
      modelSeg = formatModelSegment(ctx, modelMax + Math.floor(spare * 0.55));
      gitSeg = formatGitSegment(ctx, gitMax + Math.floor(spare * 0.45), true);
      usedW = measureCore(stateSeg, modelSeg, gitSeg, sepW);
    }
  }
  return { stateSeg, idGroup: joinGroup([modelSeg, gitSeg]), usedW };
}

function buildOptionalCandidates(
  ctx: RenderCtx,
  includeCwd: boolean,
  includeSessionId: boolean,
): OptionalCandidate[] {
  const { view, config, palette, glyphs } = ctx;
  const ascii = isAsciiMode(ctx);
  const candidates: OptionalCandidate[] = [];

  const providerPart =
    config.sections.provider && view.provider !== 'Unknown' && ctx.width >= 70 ? view.provider : null;
  const tierPart = config.sections.planTier && view.planTier ? sanitizeTerminalText(view.planTier) : null;
  const accountLabel = formatAccountLabel(providerPart, tierPart, glyphs.midDot);
  if (accountLabel) {
    const fallback =
      tierPart && tierPart !== accountLabel
        ? paint(palette, palette.brand, truncatePlainText(tierPart, 16, ascii))
        : undefined;
    candidates.push({
      primary: paint(palette, palette.brand, truncatePlainText(accountLabel, 26, ascii)),
      ...(fallback ? { fallback } : {}),
    });
  }
  if (view.agentName && ctx.width >= 80) {
    candidates.push({ primary: paint(palette, palette.accent, `@${truncatePlainText(view.agentName, 16, ascii)}`) });
  }
  if (view.vimMode && ctx.width >= 80) {
    candidates.push({ primary: paint(palette, palette.brand, `[${truncatePlainText(view.vimMode.toUpperCase(), 11, ascii)}]`) });
  }
  if (includeCwd && config.sections.cwd && view.cwd && ctx.width >= 90) {
    candidates.push({ primary: paint(palette, palette.muted, formatShortCwd(view.cwd, 24, ascii)) });
  }
  if (includeSessionId && config.sections.sessionId && view.sessionId && ctx.width >= 90) {
    candidates.push({ primary: paint(palette, palette.muted, `#${truncatePlainText(view.sessionId, 8, ascii)}`) });
  }
  if (view.email && ctx.width > 120) {
    candidates.push({ primary: paint(palette, palette.muted, truncatePlainText(view.email, 24, ascii)) });
  }
  return candidates;
}

export function buildIdentityLine(
  ctx: RenderCtx,
  includeCwd: boolean,
  includeSessionId = true,
): string {
  const sepW = visibleWidth(ctx.glyphs.sep);
  const gapW = INTRA_GROUP_GAP.length;
  const { stateSeg, idGroup, usedW: coreW } = buildCoreGroups(ctx);
  const keptOptional: string[] = [];
  let optW = 0;

  for (const item of buildOptionalCandidates(ctx, includeCwd, includeSessionId)) {
    const baseOverhead = keptOptional.length === 0 ? sepW : gapW;
    const primaryW = visibleWidth(item.primary);
    if (coreW + optW + baseOverhead + primaryW <= ctx.width) {
      keptOptional.push(item.primary);
      optW += baseOverhead + primaryW;
      continue;
    }
    if (item.fallback) {
      const fbW = visibleWidth(item.fallback);
      if (coreW + optW + baseOverhead + fbW <= ctx.width) {
        keptOptional.push(item.fallback);
        optW += baseOverhead + fbW;
      }
    }
  }
  const optGroup = joinGroup(keptOptional);
  return joinSegments([stateSeg, idGroup, optGroup], ctx.palette, ctx.glyphs);
}
