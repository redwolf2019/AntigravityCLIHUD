import { NormalizedQuotaBucket, QuotaAlertLevel } from '../quota/types.js';
import { paint, truncatePlainText, visibleWidth } from './ansi.js';
import { formatCacheAge, isAsciiMode, joinSegments, quotaColor, RenderCtx } from './format.js';
import { renderProgressBar } from './glyphs.js';
import { formatCountdown, HudLabels } from './i18n.js';

interface BucketRenderOpts {
  barCells: number;
  showBar: boolean;
  showReset: boolean;
}

function alertRank(level: QuotaAlertLevel): number {
  if (level === 'exhausted') {
    return 0;
  }
  if (level === 'critical') {
    return 1;
  }
  if (level === 'warn') {
    return 2;
  }
  if (level === 'ok') {
    return 3;
  }
  return 4;
}

export function sortQuotaBucketsByAlert(
  buckets: NormalizedQuotaBucket[],
  currentBucketId?: string | null,
): NormalizedQuotaBucket[] {
  return buckets
    .map((bucket, index) => ({
      bucket,
      index,
      priority: currentBucketId && bucket.id === currentBucketId ? -1 : alertRank(bucket.alertLevel),
    }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map((item) => item.bucket);
}

function formatQuotaWindowName(bucket: NormalizedQuotaBucket, labels: HudLabels, ascii: boolean): string {
  if (bucket.windowKind === '5h') {
    return labels.fiveHour;
  }
  if (bucket.windowKind === 'weekly') {
    return labels.weekly;
  }
  if (bucket.windowKind === 'daily') {
    return labels.daily;
  }
  if (bucket.windowKind === 'monthly') {
    return labels.monthly;
  }
  return truncatePlainText(bucket.windowLabel, 10, ascii);
}

function formatFamilyPrefix(bucket: NormalizedQuotaBucket, ascii: boolean): string {
  if (bucket.providerFamily === 'google') {
    return 'Google';
  }
  if (bucket.providerFamily === 'claude_gpt') {
    return 'Claude/GPT';
  }
  if (bucket.providerFamily === 'anthropic') {
    return 'Claude';
  }
  if (bucket.providerFamily === 'openai') {
    return 'OpenAI';
  }
  return truncatePlainText(bucket.groupName ?? bucket.id, 14, ascii);
}

export function formatQuotaPctText(remainingPct: number | null, ctx: RenderCtx): string {
  if (remainingPct === null || !Number.isFinite(remainingPct)) {
    return '--%';
  }
  const pct = Math.round(remainingPct);
  if (ctx.config.language === 'zh') {
    return `${ctx.labels.quotaLeft}${pct}%`;
  }
  return `${pct}% ${ctx.labels.quotaLeft}`;
}

function formatBucketSegment(
  bucket: NormalizedQuotaBucket,
  showProviderPrefix: boolean,
  opts: BucketRenderOpts,
  ctx: RenderCtx,
): string {
  const { palette, glyphs, labels } = ctx;
  const ascii = isAsciiMode(ctx);
  const prefix = showProviderPrefix ? `${formatFamilyPrefix(bucket, ascii)} ` : '';
  const win = formatQuotaWindowName(bucket, labels, ascii);
  const labelText = `${prefix}${win}`;
  const color = quotaColor(bucket.alertLevel, palette);
  const reset =
    opts.showReset && bucket.resetInSeconds !== null
      ? ` ${glyphs.reset}${formatCountdown(bucket.resetInSeconds)}`
      : '';

  if (bucket.disabled) {
    return paint(palette, palette.muted, `${labelText} ${labels.disabled}`);
  }
  if (bucket.exhausted) {
    const title = paint(palette, palette.muted, labelText);
    const status = paint(palette, `${palette.bold}${palette.crit}`, `${glyphs.err} ${labels.exhausted}`);
    return `${title} ${status}${paint(palette, palette.muted, reset)}`;
  }
  const barPart = opts.showBar ? ` ${renderProgressBar(bucket.remainingPct, opts.barCells, glyphs, palette, color)}` : '';
  const pctText = formatQuotaPctText(bucket.remainingPct, ctx);
  const pctColor = bucket.remainingPct !== null ? color : palette.muted;
  const alert = bucket.alertLevel === 'critical' || bucket.alertLevel === 'warn' ? ` ${glyphs.warn}` : '';
  return `${paint(palette, palette.muted, labelText)}${barPart} ${paint(palette, pctColor, `${pctText}${alert}`)}${paint(palette, palette.muted, reset)}`;
}

function formatOverflowBadge(hidden: NormalizedQuotaBucket[], ctx: RenderCtx): string {
  if (hidden.length === 0) {
    return '';
  }
  const { palette } = ctx;
  const criticalCount = hidden.filter(
    (b) => b.exhausted || b.alertLevel === 'exhausted' || b.alertLevel === 'critical',
  ).length;
  if (criticalCount > 0) {
    return paint(palette, `${palette.bold}${palette.crit}`, `+${hidden.length}(${criticalCount}!)`);
  }
  const warnCount = hidden.filter((b) => b.alertLevel === 'warn').length;
  if (warnCount > 0) {
    return paint(palette, palette.warn, `+${hidden.length}(${warnCount}!)`);
  }
  return paint(palette, palette.muted, `+${hidden.length}`);
}

function formatCacheBadge(ctx: RenderCtx, compact: boolean): string {
  if (ctx.view.quota.source !== 'cache') {
    return '';
  }
  const age = compact ? null : formatCacheAge(ctx.view.quota.updatedAtMs, ctx.nowMs);
  const text = age ? `(${ctx.labels.cachedTag} ${age})` : `[${ctx.labels.cachedTag}]`;
  return paint(ctx.palette, ctx.palette.muted, text);
}

function fitFirstBucket(
  bucket: NormalizedQuotaBucket,
  barCells: number,
  maxWidth: number,
  ctx: RenderCtx,
): string {
  const attempts: BucketRenderOpts[] = [
    { barCells, showBar: true, showReset: true },
    { barCells: 4, showBar: true, showReset: true },
    { barCells: 4, showBar: true, showReset: false },
    { barCells: 0, showBar: false, showReset: false },
  ];
  let last = '';
  for (const opts of attempts) {
    last = formatBucketSegment(bucket, true, opts, ctx);
    if (visibleWidth(last) <= maxWidth) {
      return last;
    }
  }
  return last;
}

function appendCacheBadge(kept: string[], usedW: number, ctx: RenderCtx): void {
  if (kept.length === 0) {
    return;
  }
  const fullCache = formatCacheBadge(ctx, false);
  const shortCache = formatCacheBadge(ctx, true);
  if (fullCache && usedW + 2 + visibleWidth(fullCache) <= ctx.width) {
    kept[kept.length - 1] = `${kept[kept.length - 1]}  ${fullCache}`;
  } else if (shortCache && usedW + 2 + visibleWidth(shortCache) <= ctx.width) {
    kept[kept.length - 1] = `${kept[kept.length - 1]}  ${shortCache}`;
  }
}

function packQuotaRow(
  buckets: NormalizedQuotaBucket[],
  startIndex: number,
  barCells: number,
  isLastRow: boolean,
  ctx: RenderCtx,
): { line: string; nextIndex: number } {
  const sepW = visibleWidth(ctx.glyphs.sep);
  const fullCache = isLastRow ? formatCacheBadge(ctx, false) : '';
  const cacheReserve = fullCache ? 2 + visibleWidth(fullCache) : 0;
  const kept: string[] = [];
  let usedW = 0;
  let prevFamily = '';
  let idx = startIndex;

  while (idx < buckets.length) {
    const bucket = buckets[idx]!;
    const showPrefix = bucket.providerFamily !== prevFamily || kept.length === 0;
    const overflowIfMore = isLastRow ? formatOverflowBadge(buckets.slice(idx + 1), ctx) : '';
    const overflowReserve = overflowIfMore ? sepW + visibleWidth(overflowIfMore) : 0;

    if (kept.length === 0) {
      const seg = fitFirstBucket(bucket, barCells, Math.max(12, ctx.width - overflowReserve), ctx);
      kept.push(seg);
      usedW = visibleWidth(seg);
      prevFamily = bucket.providerFamily;
      idx += 1;
      continue;
    }
    const seg = formatBucketSegment(bucket, showPrefix, { barCells, showBar: true, showReset: true }, ctx);
    const addW = sepW + visibleWidth(seg);
    if (usedW + addW + overflowReserve + cacheReserve > ctx.width) {
      break;
    }
    kept.push(seg);
    usedW += addW;
    prevFamily = bucket.providerFamily;
    idx += 1;
  }

  if (isLastRow && idx < buckets.length) {
    const badge = formatOverflowBadge(buckets.slice(idx), ctx);
    if (badge && usedW + sepW + visibleWidth(badge) <= ctx.width) {
      kept.push(badge);
      usedW += sepW + visibleWidth(badge);
    }
  }
  if (isLastRow) {
    appendCacheBadge(kept, usedW, ctx);
  }
  return { line: joinSegments(kept, ctx.palette, ctx.glyphs), nextIndex: idx };
}

export function buildQuotaLines(ctx: RenderCtx, multiline: boolean): string[] {
  const { view, config, palette, labels } = ctx;
  if (!config.sections.quota) {
    return [];
  }
  if (view.quota.buckets.length === 0) {
    return [paint(palette, palette.muted, `${labels.quotaLabel} ${labels.na}`)];
  }
  const ordered = sortQuotaBucketsByAlert(view.quota.buckets, view.quota.currentModelBucket?.id);
  const barCells = ctx.width < 80 ? 5 : 8;
  const maxRows = multiline ? 2 : 1;
  const lines: string[] = [];
  let nextIdx = 0;

  for (let row = 0; row < maxRows && nextIdx < ordered.length; row += 1) {
    const isLastRow = row === maxRows - 1;
    const packed = packQuotaRow(ordered, nextIdx, barCells, isLastRow, ctx);
    if (packed.line.length > 0) {
      lines.push(packed.line);
    }
    if (packed.nextIndex === nextIdx) {
      break;
    }
    nextIdx = packed.nextIndex;
  }
  return lines;
}

export function buildQuotaLine(ctx: RenderCtx): string {
  return buildQuotaLines(ctx, false)[0] ?? '';
}
