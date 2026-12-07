import { HudGlyphMode } from '../config/schema.js';
import { Palette, paint } from './ansi.js';

export type ResolvedGlyphSet = 'unicode' | 'nerd' | 'ascii';

export interface GlyphSet {
  mode: ResolvedGlyphSet;
  branch: string;
  bolt: string;
  dot: string;
  halfDot: string;
  warn: string;
  err: string;
  sep: string;
  barFull: string;
  barEmpty: string;
  midDot: string;
  reset: string;
  ellipsis: string;
}

export function resolveGlyphMode(mode: HudGlyphMode, env: NodeJS.ProcessEnv = process.env): ResolvedGlyphSet {
  if (mode !== 'auto') {
    return mode;
  }
  if (env.TERM === 'dumb' || env.TERM === 'vt100') {
    return 'ascii';
  }
  const effectiveLocale = (env.LC_ALL || env.LC_CTYPE || env.LANG || '').trim().toUpperCase();
  if (effectiveLocale.length > 0 && !effectiveLocale.includes('UTF-8') && !effectiveLocale.includes('UTF8')) {
    return 'ascii';
  }
  return 'unicode';
}

const ASCII_GLYPHS: GlyphSet = {
  mode: 'ascii',
  branch: 'git:',
  bolt: '>',
  dot: '*',
  halfDot: '~',
  warn: '!',
  err: 'x',
  sep: ' | ',
  barFull: '#',
  barEmpty: '-',
  midDot: '/',
  reset: 'rst ',
  ellipsis: '..',
};

const NERD_GLYPHS: GlyphSet = {
  mode: 'nerd',
  branch: '\ue0a0 ',
  bolt: '\uf0e7',
  dot: '●',
  halfDot: '◐',
  warn: '\uf071',
  err: '\uf00d',
  sep: ' │ ',
  barFull: '█',
  barEmpty: '░',
  midDot: '·',
  reset: '↻ ',
  ellipsis: '…',
};

const UNICODE_GLYPHS: GlyphSet = {
  mode: 'unicode',
  branch: '⎇ ',
  bolt: '⚡',
  dot: '●',
  halfDot: '◐',
  warn: '⚠',
  err: '✕',
  sep: ' │ ',
  barFull: '█',
  barEmpty: '░',
  midDot: '·',
  reset: '↻ ',
  ellipsis: '…',
};

export function getGlyphs(mode: ResolvedGlyphSet): GlyphSet {
  if (mode === 'ascii') {
    return ASCII_GLYPHS;
  }
  if (mode === 'nerd') {
    return NERD_GLYPHS;
  }
  return UNICODE_GLYPHS;
}

export function renderProgressBar(
  pct: number | null,
  widthCells: number,
  glyphs: GlyphSet,
  palette: Palette,
  color: string,
): string {
  const safeCells = Math.max(4, Math.min(20, widthCells));
  const openBracket = paint(palette, palette.muted, '[');
  const closeBracket = paint(palette, palette.muted, ']');
  if (pct === null || !Number.isFinite(pct)) {
    const emptyTrack = paint(palette, palette.muted, glyphs.barEmpty.repeat(safeCells));
    return `${openBracket}${emptyTrack}${closeBracket}`;
  }
  const clamped = Math.max(0, Math.min(100, pct));
  const filled =
    clamped <= 0
      ? 0
      : clamped >= 100
        ? safeCells
        : Math.max(1, Math.min(safeCells - 1, Math.round((clamped / 100) * safeCells)));
  const empty = Math.max(0, safeCells - filled);
  const filledPart = paint(palette, color, glyphs.barFull.repeat(filled));
  const emptyPart = paint(palette, palette.muted, glyphs.barEmpty.repeat(empty));
  return `${openBracket}${filledPart}${emptyPart}${closeBracket}`;
}
