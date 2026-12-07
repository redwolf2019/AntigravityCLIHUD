import * as os from 'node:os';
import { HudConfig } from '../config/schema.js';
import { ContextPressureLevel, HudViewModel } from '../metrics/types.js';
import { QuotaAlertLevel } from '../quota/types.js';
import {
  Palette,
  paint,
  sanitizeTerminalText,
  truncatePlainText,
  visibleWidth,
} from './ansi.js';
import { GlyphSet } from './glyphs.js';
import { HudLabels } from './i18n.js';

export interface RenderCtx {
  view: HudViewModel;
  config: HudConfig;
  palette: Palette;
  glyphs: GlyphSet;
  labels: HudLabels;
  width: number;
  nowMs: number;
}

export const INTRA_GROUP_GAP = '  ';

export function isAsciiMode(ctx: RenderCtx): boolean {
  return ctx.glyphs.mode === 'ascii';
}

export function joinGroup(items: string[]): string {
  return items.filter((s) => s.length > 0).join(INTRA_GROUP_GAP);
}

export function joinSegments(segments: string[], palette: Palette, glyphs: GlyphSet): string {
  const nonEmpty = segments.filter((s) => s.length > 0);
  const sep = paint(palette, palette.sep, glyphs.sep);
  return nonEmpty.join(sep);
}

export function paintMetric(
  palette: Palette,
  label: string,
  value: string,
  valueColor: string,
): string {
  return `${paint(palette, palette.muted, label)} ${paint(palette, valueColor, value)}`;
}

export function contextPressureColor(
  level: ContextPressureLevel,
  palette: Palette,
  hasValue: boolean,
): string {
  if (!hasValue) {
    return palette.muted;
  }
  if (level === 'critical') {
    return palette.crit;
  }
  if (level === 'high') {
    return palette.high;
  }
  if (level === 'warn') {
    return palette.warn;
  }
  return palette.ok;
}

export function quotaColor(level: QuotaAlertLevel, palette: Palette): string {
  if (level === 'exhausted' || level === 'critical') {
    return palette.crit;
  }
  if (level === 'warn') {
    return palette.warn;
  }
  if (level === 'disabled') {
    return palette.muted;
  }
  return palette.ok;
}

export function fitGroupToWidth(items: string[], maxWidth: number): string {
  const gapW = INTRA_GROUP_GAP.length;
  const kept: string[] = [];
  let usedW = 0;

  for (const item of items) {
    if (!item) {
      continue;
    }
    const w = visibleWidth(item);
    const addW = kept.length === 0 ? w : gapW + w;
    if (kept.length > 0 && usedW + addW > maxWidth) {
      break;
    }
    kept.push(item);
    usedW += addW;
  }
  return kept.join(INTRA_GROUP_GAP);
}

export function fitSegmentsToWidth(segments: string[], ctx: RenderCtx): string {
  const sep = paint(ctx.palette, ctx.palette.sep, ctx.glyphs.sep);
  const sepW = visibleWidth(ctx.glyphs.sep);
  const kept: string[] = [];
  let usedW = 0;

  for (const seg of segments) {
    if (!seg) {
      continue;
    }
    const w = visibleWidth(seg);
    const addW = kept.length === 0 ? w : sepW + w;
    if (kept.length > 0 && usedW + addW > ctx.width) {
      break;
    }
    kept.push(seg);
    usedW += addW;
  }
  return kept.join(sep);
}

export function formatShortCwd(
  cwd: string | null,
  maxCols: number,
  asciiFallback = false,
): string {
  if (!cwd) {
    return '';
  }
  const clean = sanitizeTerminalText(cwd);
  const home = os.homedir();
  const shortened =
    clean === home
      ? '~'
      : clean.startsWith(`${home}/`) || clean.startsWith(`${home}\\`)
        ? `~${clean.slice(home.length)}`
        : clean;
  if (visibleWidth(shortened) <= maxCols) {
    return shortened;
  }
  const sep = shortened.includes('\\') && !shortened.includes('/') ? '\\' : '/';
  const parts = shortened.split(/[\\/]+/).filter((p) => p.length > 0);
  if (parts.length <= 2) {
    return truncatePlainText(shortened, maxCols, asciiFallback);
  }
  const prefix = asciiFallback ? `..${sep}` : `…${sep}`;
  return truncatePlainText(`${prefix}${parts.slice(-2).join(sep)}`, maxCols, asciiFallback);
}

export function formatAccountLabel(
  provider: string | null,
  tier: string | null,
  midDot: string,
): string | null {
  const cleanProvider = provider ? sanitizeTerminalText(provider) : null;
  const cleanTier = tier ? sanitizeTerminalText(tier) : null;
  if (cleanProvider && cleanTier) {
    if (cleanTier.toLowerCase().includes(cleanProvider.toLowerCase())) {
      return cleanTier;
    }
    return `${cleanProvider} ${midDot} ${cleanTier}`;
  }
  return cleanProvider ?? cleanTier;
}

export function formatCacheAge(updatedAtMs: number | null, nowMs: number): string | null {
  if (updatedAtMs === null || !Number.isFinite(updatedAtMs)) {
    return null;
  }
  const diffMs = nowMs - updatedAtMs;
  if (diffMs < 0 || diffMs > 7 * 86_400_000) {
    return null;
  }
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) {
    return `${mins}m`;
  }
  return `${Math.floor(mins / 60)}h`;
}

export function isColdStartSession(view: HudViewModel): boolean {
  if (!view.validInput) {
    return false;
  }
  const noTokens =
    view.tokens.headlineSpeedTokPerSec === null &&
    view.tokens.turnInputTokens === null &&
    view.tokens.turnOutputTokens === null &&
    view.tokens.sessionTotalTokens === null;
  const noContext = view.context.usedTokens === null && view.context.usedPercentage === null;
  const noActivity =
    view.activity.toolCalls === 0 &&
    view.activity.toolFailures === 0 &&
    view.activity.subagentCount === 0 &&
    view.activity.pendingInputCount === 0 &&
    !view.activity.toolConfirmationPending &&
    view.activity.state !== 'error';
  return noTokens && noContext && noActivity && view.cost.kind === 'none';
}
