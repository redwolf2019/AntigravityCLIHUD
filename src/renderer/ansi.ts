import { stripVTControlCharacters } from 'node:util';
import { HudTheme } from '../config/schema.js';

export type ResolvedTheme = 'dark' | 'light' | 'mono';

export interface Palette {
  theme: ResolvedTheme;
  reset: string;
  bold: string;
  fg: string;
  muted: string;
  accent: string;
  brand: string;
  ok: string;
  warn: string;
  high: string;
  crit: string;
  sep: string;
}

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const REGIONAL_INDICATOR_RE = /\p{Regional_Indicator}/u;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;
const EMOJI_PRESENTATION_RE = /\p{Emoji_Presentation}/u;
const COMBINING_MARK_RE = /^\p{Mark}+$/u;
const BIDI_CONTROL_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function hasPositiveForceColor(env: NodeJS.ProcessEnv): boolean {
  const raw = (env.FORCE_COLOR ?? '').trim().toLowerCase();
  return raw !== '' && raw !== '0' && raw !== 'false';
}

function isLightAnsiBg(bgNum: number): boolean {
  if (bgNum >= 0 && bgNum <= 15) {
    return bgNum === 7 || (bgNum >= 9 && bgNum <= 15);
  }
  if (bgNum >= 16 && bgNum <= 231) {
    const idx = bgNum - 16;
    const r = Math.floor(idx / 36);
    const g = Math.floor((idx % 36) / 6);
    const b = idx % 6;
    return 0.299 * r + 0.587 * g + 0.114 * b >= 3.0;
  }
  if (bgNum >= 232 && bgNum <= 255) {
    return bgNum >= 244;
  }
  return false;
}

export function resolveTheme(theme: HudTheme, env: NodeJS.ProcessEnv = process.env): ResolvedTheme {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') {
    return 'mono';
  }
  const forceRaw = (env.FORCE_COLOR ?? '').trim().toLowerCase();
  if (forceRaw === '0' || forceRaw === 'false') {
    return 'mono';
  }
  if (env.TERM === 'dumb' && !hasPositiveForceColor(env)) {
    return 'mono';
  }
  if (theme !== 'auto') {
    return theme;
  }
  const colorFgBg = env.COLORFGBG ?? '';
  const parts = colorFgBg.split(';');
  const bgNum = Number(parts[parts.length - 1]);
  if (parts.length >= 2 && Number.isFinite(bgNum) && isLightAnsiBg(bgNum)) {
    return 'light';
  }
  return 'dark';
}

function supports256Color(env: NodeJS.ProcessEnv): boolean {
  const forceRaw = (env.FORCE_COLOR ?? '').trim().toLowerCase();
  if (forceRaw === '1') {
    return false;
  }
  if (forceRaw === '2' || forceRaw === '3') {
    return true;
  }
  const colorTerm = (env.COLORTERM ?? '').toLowerCase();
  if (colorTerm.includes('truecolor') || colorTerm.includes('24bit')) {
    return true;
  }
  const term = (env.TERM ?? '').toLowerCase();
  if (
    term.includes('256color') ||
    term.includes('kitty') ||
    term.includes('alacritty') ||
    term.includes('wezterm') ||
    term.includes('ghostty')
  ) {
    return true;
  }
  const termProgram = (env.TERM_PROGRAM ?? '').toLowerCase();
  return termProgram.length > 0 && termProgram !== 'dumb';
}

const MONO_PALETTE: Palette = {
  theme: 'mono',
  reset: '',
  bold: '',
  fg: '',
  muted: '',
  accent: '',
  brand: '',
  ok: '',
  warn: '',
  high: '',
  crit: '',
  sep: '',
};

const LIGHT_PALETTE_256: Palette = {
  theme: 'light',
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  fg: '\x1b[30m',
  muted: '\x1b[90m',
  accent: '\x1b[34m',
  brand: '\x1b[35m',
  ok: '\x1b[32m',
  warn: '\x1b[38;5;130m',
  high: '\x1b[38;5;166m',
  crit: '\x1b[31m',
  sep: '\x1b[90m',
};

const LIGHT_PALETTE_16: Palette = {
  ...LIGHT_PALETTE_256,
  warn: '\x1b[1;33m',
  high: '\x1b[1;31m',
};

const DARK_PALETTE_256: Palette = {
  theme: 'dark',
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  fg: '\x1b[39m',
  muted: '\x1b[90m',
  accent: '\x1b[96m',
  brand: '\x1b[94m',
  ok: '\x1b[92m',
  warn: '\x1b[93m',
  high: '\x1b[38;5;208m',
  crit: '\x1b[91m',
  sep: '\x1b[90m',
};

const DARK_PALETTE_16: Palette = {
  ...DARK_PALETTE_256,
  high: '\x1b[1;93m',
};

export function createPalette(theme: ResolvedTheme, env: NodeJS.ProcessEnv = process.env): Palette {
  if (theme === 'mono') {
    return MONO_PALETTE;
  }
  const has256 = supports256Color(env);
  if (theme === 'light') {
    return has256 ? LIGHT_PALETTE_256 : LIGHT_PALETTE_16;
  }
  return has256 ? DARK_PALETTE_256 : DARK_PALETTE_16;
}

export function paint(palette: Palette, color: string, text: string): string {
  if (!color || text.length === 0) {
    return text;
  }
  return `${color}${text}${palette.reset}`;
}

export function sanitizeTerminalText(raw: string): string {
  const stripped = stripVTControlCharacters(raw).replace(BIDI_CONTROL_RE, '');
  return stripped.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim();
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function isZeroWidthCodePoint(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp < 0xa0) ||
    cp === 0x00ad ||
    cp === 0x061c ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    cp === 0x2060 ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x20d0 && cp <= 0x20ff)
  );
}

export function charDisplayWidth(grapheme: string): number {
  const cp = grapheme.codePointAt(0);
  if (cp === undefined) {
    return 0;
  }
  if (isZeroWidthCodePoint(cp) || COMBINING_MARK_RE.test(grapheme)) {
    return 0;
  }
  if (grapheme.includes('\u200d')) {
    return 2;
  }
  if (grapheme.includes('\ufe0f') && EXTENDED_PICTOGRAPHIC_RE.test(grapheme)) {
    return 2;
  }
  if (grapheme.length > 2 && REGIONAL_INDICATOR_RE.test(grapheme)) {
    return 2;
  }
  if (EMOJI_PRESENTATION_RE.test(grapheme)) {
    return 2;
  }
  return isWideCodePoint(cp) ? 2 : 1;
}

export function visibleWidth(text: string): number {
  const plain = stripVTControlCharacters(text);
  let width = 0;
  for (const { segment } of GRAPHEME_SEGMENTER.segment(plain)) {
    width += charDisplayWidth(segment);
  }
  return width;
}

function pickEllipsis(maxCols: number, asciiFallback: boolean): string {
  if (!asciiFallback) {
    return '…';
  }
  return maxCols >= 4 ? '..' : '.';
}

export function truncatePlainText(
  text: string,
  maxCols: number,
  asciiFallback = false,
): string {
  const clean = sanitizeTerminalText(text);
  if (maxCols <= 0) {
    return '';
  }
  if (visibleWidth(clean) <= maxCols) {
    return clean;
  }
  const ellipsis = pickEllipsis(maxCols, asciiFallback);
  const reserve = visibleWidth(ellipsis);
  if (maxCols <= reserve) {
    return ellipsis.slice(0, maxCols);
  }
  let used = 0;
  let out = '';
  for (const { segment } of GRAPHEME_SEGMENTER.segment(clean)) {
    const w = charDisplayWidth(segment);
    if (used + w + reserve > maxCols) {
      return `${out}${ellipsis}`;
    }
    out += segment;
    used += w;
  }
  return out;
}

function consumePlainChunk(
  chunk: string,
  used: number,
  limit: number,
): { out: string; used: number; truncated: boolean } {
  let out = '';
  let nextUsed = used;
  for (const { segment } of GRAPHEME_SEGMENTER.segment(chunk)) {
    const w = charDisplayWidth(segment);
    if (nextUsed + w > limit) {
      return { out, used: nextUsed, truncated: true };
    }
    out += segment;
    nextUsed += w;
  }
  return { out, used: nextUsed, truncated: false };
}

export function truncateAnsi(text: string, maxCols: number, asciiFallback = false): string {
  if (maxCols <= 0) {
    return '';
  }
  if (visibleWidth(text) <= maxCols) {
    return text;
  }
  const ellipsis = pickEllipsis(maxCols, asciiFallback);
  const limit = Math.max(0, maxCols - visibleWidth(ellipsis));
  const ansiRegex = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
  let out = '';
  let used = 0;
  let lastIdx = 0;
  let hasAnsi = false;
  let match: RegExpExecArray | null;

  while ((match = ansiRegex.exec(text)) !== null) {
    const step = consumePlainChunk(text.slice(lastIdx, match.index), used, limit);
    out += step.out;
    used = step.used;
    if (step.truncated) {
      return `${out}${ellipsis}${hasAnsi ? '\x1b[0m' : ''}`;
    }
    out += match[0];
    hasAnsi = true;
    lastIdx = ansiRegex.lastIndex;
  }
  const tail = consumePlainChunk(text.slice(lastIdx), used, limit);
  out += tail.out;
  const suffix = tail.truncated ? ellipsis : '';
  return `${out}${suffix}${hasAnsi ? '\x1b[0m' : ''}`;
}
