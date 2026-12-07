import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out.sort();
}

function listDirectories(dir: string): string[] {
  const out: string[] = [dir];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      out.push(...listDirectories(path.join(dir, entry.name)));
    }
  }
  return out.sort();
}

function canStartRegex(prevNonWs: string, prevWord: string): boolean {
  if (prevNonWs === '' || '(=[,;:!&|?+-*%<>^{}~'.includes(prevNonWs)) {
    return true;
  }
  return ['return', 'case', 'throw', 'else', 'yield', 'await', 'typeof', 'void', 'delete'].includes(prevWord);
}

interface ScanFindings {
  commentLines: number[];
  anyViolations: number[];
  longFunctions: { line: number; length: number }[];
}

function skipStringLiteral(src: string, start: number, quote: string): { end: number; linesAdded: number } {
  let i = start + 1;
  let linesAdded = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') {
      linesAdded += 1;
    }
    if (ch === '\\') {
      if (src[i + 1] === '\n') {
        linesAdded += 1;
      }
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { end: i, linesAdded };
    }
    i += 1;
  }
  return { end: src.length - 1, linesAdded };
}

function skipRegexLiteral(src: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      inClass = true;
    } else if (ch === ']') {
      inClass = false;
    } else if (ch === '/' && !inClass) {
      return i;
    } else if (ch === '\n') {
      return i - 1;
    }
    i += 1;
  }
  return src.length - 1;
}

interface ScannerState {
  line: number;
  prevNonWs: string;
  wordBuf: string;
  lastWord: string;
  braceDepth: number;
  pendingFuncLine: number | null;
  funcStack: { startLine: number; depth: number }[];
  tmplBraceStack: number[];
  commentLines: number[];
  anyViolations: number[];
  longFunctions: { line: number; length: number }[];
}

function flushWord(state: ScannerState): void {
  if (state.wordBuf.length === 0) {
    return;
  }
  if (state.wordBuf === 'any' && (state.prevNonWs === ':' || state.prevNonWs === '<' || state.lastWord === 'as')) {
    state.anyViolations.push(state.line);
  }
  state.lastWord = state.wordBuf;
  state.wordBuf = '';
}

function handleBraceOrArrow(src: string, idx: number, ch: string, next: string, state: ScannerState): number | null {
  if (ch === '=' && next === '>') {
    state.pendingFuncLine = state.line;
  }
  if (ch === '{') {
    state.braceDepth += 1;
    if (state.pendingFuncLine !== null) {
      state.funcStack.push({ startLine: state.pendingFuncLine, depth: state.braceDepth });
      state.pendingFuncLine = null;
    }
    return null;
  }
  if (ch === '}') {
    const topFunc = state.funcStack[state.funcStack.length - 1];
    if (topFunc && topFunc.depth === state.braceDepth) {
      state.funcStack.pop();
      const span = state.line - topFunc.startLine + 1;
      if (span > 50) {
        state.longFunctions.push({ line: topFunc.startLine, length: span });
      }
    }
    state.braceDepth = Math.max(0, state.braceDepth - 1);
    const tmplDepth = state.tmplBraceStack[state.tmplBraceStack.length - 1];
    if (tmplDepth !== undefined && tmplDepth === state.braceDepth) {
      state.tmplBraceStack.pop();
      const resumed = skipTemplateUntilExprOrEnd(src, idx, state.tmplBraceStack, state.braceDepth);
      state.line += resumed.linesAdded;
      return resumed.end;
    }
  } else if (ch === ';' && state.pendingFuncLine !== null) {
    state.pendingFuncLine = null;
  }
  return null;
}

function skipCommentIfPresent(src: string, idx: number, ch: string, next: string, state: ScannerState): number | null {
  if (ch === '/' && next === '/') {
    state.commentLines.push(state.line);
    let j = idx;
    while (j < src.length && src[j] !== '\n') {
      j += 1;
    }
    state.line += 1;
    return j;
  }
  if (ch === '/' && next === '*') {
    state.commentLines.push(state.line);
    let j = idx + 2;
    while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) {
      if (src[j] === '\n') {
        state.line += 1;
      }
      j += 1;
    }
    return j + 1;
  }
  return null;
}

function stepScannerChar(src: string, idx: number, state: ScannerState): number {
  const ch = src[idx] ?? '';
  const next = src[idx + 1] ?? '';
  if (ch === '\n') {
    state.line += 1;
    return idx;
  }
  if (ch === "'" || ch === '"') {
    const skipped = skipStringLiteral(src, idx, ch);
    state.line += skipped.linesAdded;
    state.prevNonWs = ch;
    state.wordBuf = '';
    return skipped.end;
  }
  if (ch === '`') {
    const skipped = skipTemplateUntilExprOrEnd(src, idx, state.tmplBraceStack, state.braceDepth);
    state.line += skipped.linesAdded;
    state.prevNonWs = '`';
    state.wordBuf = '';
    return skipped.end;
  }
  const commentEnd = skipCommentIfPresent(src, idx, ch, next, state);
  if (commentEnd !== null) {
    return commentEnd;
  }
  if (ch === '/' && canStartRegex(state.prevNonWs, state.lastWord)) {
    state.prevNonWs = '/';
    state.wordBuf = '';
    return skipRegexLiteral(src, idx);
  }
  if (/[A-Za-z0-9_$]/.test(ch)) {
    state.wordBuf += ch;
    if (state.wordBuf === 'function') {
      state.pendingFuncLine = state.line;
    }
    state.prevNonWs = ch;
    return idx;
  }
  flushWord(state);
  const resumed = handleBraceOrArrow(src, idx, ch, next, state);
  if (!/\s/.test(ch)) {
    state.prevNonWs = ch;
  }
  return resumed ?? idx;
}

function scanTypeScriptSource(src: string): ScanFindings {
  const state: ScannerState = {
    line: 1,
    prevNonWs: '',
    wordBuf: '',
    lastWord: '',
    braceDepth: 0,
    pendingFuncLine: null,
    funcStack: [],
    tmplBraceStack: [],
    commentLines: [],
    anyViolations: [],
    longFunctions: [],
  };
  for (let i = 0; i < src.length; i += 1) {
    i = stepScannerChar(src, i, state);
  }
  return {
    commentLines: state.commentLines,
    anyViolations: state.anyViolations,
    longFunctions: state.longFunctions,
  };
}

function skipTemplateUntilExprOrEnd(
  src: string,
  start: number,
  tmplBraceStack: number[],
  braceDepth: number,
): { end: number; linesAdded: number } {
  let i = start + 1;
  let linesAdded = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') {
      linesAdded += 1;
    }
    if (ch === '\\') {
      if (src[i + 1] === '\n') {
        linesAdded += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '$' && src[i + 1] === '{') {
      tmplBraceStack.push(braceDepth);
      return { end: i, linesAdded };
    }
    if (ch === '`') {
      return { end: i, linesAdded };
    }
    i += 1;
  }
  return { end: src.length - 1, linesAdded };
}

describe('repository code conventions', () => {
  const rootDir = path.resolve(import.meta.dirname, '..', '..');
  const srcDir = path.join(rootDir, 'src');
  const testsDir = path.join(rootDir, 'tests');

  it('requires a doc.ts contract in every src directory', () => {
    for (const dir of listDirectories(srcDir)) {
      const docFile = path.join(dir, 'doc.ts');
      assert.ok(fs.existsSync(docFile), `Missing doc.ts in ${dir}`);
      const content = fs.readFileSync(docFile, 'utf8');
      assert.match(content, /@packageDocumentation/);
      assert.match(content, /export \{\};/);
    }
  });

  it('enforces zero comments outside doc.ts, <= 500 lines/file, <= 50 lines/function, and no any', () => {
    const files = [...listTsFiles(srcDir), ...listTsFiles(testsDir)];
    for (const filePath of files) {
      const text = fs.readFileSync(filePath, 'utf8');
      const lineCount = text.split('\n').length;
      assert.ok(lineCount <= 500, `${filePath} exceeds 500 lines (${lineCount})`);
      if (path.basename(filePath) === 'doc.ts') {
        continue;
      }
      const findings = scanTypeScriptSource(text);
      assert.deepEqual(findings.commentLines, [], `Unexpected comment(s) in ${filePath} at lines ${findings.commentLines.join(',')}`);
      assert.deepEqual(findings.anyViolations, [], `Unexpected 'any' in ${filePath} at lines ${findings.anyViolations.join(',')}`);
      assert.deepEqual(
        findings.longFunctions,
        [],
        `Function(s) > 50 lines in ${filePath}: ${JSON.stringify(findings.longFunctions)}`,
      );
    }
  });
});
