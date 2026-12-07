import * as fs from 'node:fs';
import * as path from 'node:path';
import { isPlainObject } from '../config/schema.js';
import { ToolTimeInterval, TranscriptDelta, TranscriptModelStep } from './types.js';

function emptyDelta(nextOffset: number, reset: boolean): TranscriptDelta {
  return {
    reset,
    nextOffset,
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
}

function parseIsoMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

function nonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function optNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function parseToolCalls(raw: unknown): { toolNames: string[]; subagentInvocations: number } {
  if (!Array.isArray(raw)) {
    return { toolNames: [], subagentInvocations: 0 };
  }
  const toolNames: string[] = [];
  let subagentInvocations = 0;
  for (const call of raw) {
    if (!isPlainObject(call) || typeof call.name !== 'string') {
      continue;
    }
    const name = call.name.trim();
    if (name.length > 0) {
      toolNames.push(name);
      if (name === 'invoke_subagent') {
        subagentInvocations += 1;
      }
    }
  }
  return { toolNames, subagentInvocations };
}

function extractToolInterval(content: unknown, fallbackStartMs: number | null): ToolTimeInterval | null {
  if (typeof content !== 'string' || content.length === 0) {
    return null;
  }
  const head = content.slice(0, 260);
  const createdMatch = /Created At:\s*([^\r\n]+)/.exec(head);
  const completedMatch = /Completed At:\s*([^\r\n]+)/.exec(head);
  const startMs = parseIsoMs(createdMatch?.[1] ?? null) ?? fallbackStartMs;
  const endMs = parseIsoMs(completedMatch?.[1] ?? null);
  if (startMs !== null && endMs !== null && endMs >= startMs) {
    return { startMs, endMs };
  }
  return null;
}

function parseModelStep(entry: Record<string, unknown>, createdAtMs: number | null): TranscriptModelStep {
  const calls = parseToolCalls(entry.tool_calls ?? entry.toolCalls);
  const status = typeof entry.status === 'string' ? entry.status.toUpperCase() : '';
  return {
    stepIndex: typeof entry.step_index === 'number' ? entry.step_index : null,
    createdAtMs,
    completedAtMs: parseIsoMs(entry.completed_at ?? entry.completedAt),
    inferredCompletedAtMs: null,
    durationMs: optNumber(entry.duration_ms ?? entry.durationMs),
    firstTokenAtMs: parseIsoMs(entry.first_token_at ?? entry.firstTokenAt),
    ttftMs: optNumber(entry.ttft_ms ?? entry.ttftMs),
    model: typeof entry.model === 'string' ? entry.model.trim() : null,
    inputTokens: nonNegInt(entry.input_tokens ?? entry.inputTokens),
    cacheReadTokens: nonNegInt(entry.cache_read_tokens ?? entry.cacheReadTokens),
    cacheWriteTokens: nonNegInt(
      entry.cache_write_tokens ?? entry.cacheWriteTokens ?? entry.cache_creation_input_tokens,
    ),
    outputTokens: nonNegInt(entry.output_tokens ?? entry.outputTokens),
    thinkingTokens: nonNegInt(entry.thinking_tokens ?? entry.thinkingTokens),
    toolNames: calls.toolNames,
    subagentInvocations: calls.subagentInvocations,
    errored: status === 'ERROR' || status === 'FAILED' || typeof entry.error === 'string',
  };
}

function applyTranscriptEntry(delta: TranscriptDelta, entry: Record<string, unknown>): void {
  const type = typeof entry.type === 'string' ? entry.type.toUpperCase() : '';
  const createdAtMs = parseIsoMs(entry.created_at ?? entry.createdAt ?? entry.timestamp);
  if (createdAtMs !== null) {
    delta.lastEventAtMs = createdAtMs;
    if (delta.sessionStartedAtMs === null) {
      delta.sessionStartedAtMs = createdAtMs;
    }
  }

  if (type === 'USER_INPUT') {
    if (createdAtMs !== null) {
      delta.lastUserInputAtMs = createdAtMs;
    }
    return;
  }

  if (type === 'PLANNER_RESPONSE' || type === 'MODEL_RESPONSE') {
    delta.modelSteps.push(parseModelStep(entry, createdAtMs));
    return;
  }

  if (type === 'GENERIC' || type === 'TOOL_RESULT') {
    const status = typeof entry.status === 'string' ? entry.status.toUpperCase() : '';
    const interval = extractToolInterval(entry.content, createdAtMs);
    const toolStartMs = interval?.startMs ?? createdAtMs;
    const prevStep = delta.modelSteps[delta.modelSteps.length - 1];
    if (
      prevStep &&
      prevStep.completedAtMs === null &&
      prevStep.inferredCompletedAtMs === null &&
      prevStep.createdAtMs !== null &&
      toolStartMs !== null &&
      toolStartMs >= prevStep.createdAtMs
    ) {
      prevStep.inferredCompletedAtMs = toolStartMs;
    }
    if (interval) {
      delta.toolIntervals.push(interval);
      delta.lastEventAtMs = Math.max(delta.lastEventAtMs ?? interval.endMs, interval.endMs);
    }
    if (interval || status === 'ERROR' || status === 'FAILED' || typeof entry.error === 'string') {
      delta.toolResultCount += 1;
      if (status === 'ERROR' || status === 'FAILED' || typeof entry.error === 'string') {
        delta.toolResultErrors += 1;
      }
    }
  }
}

function probeFirstTimestamp(fd: number): number | null {
  const buf = Buffer.alloc(4096);
  const read = fs.readSync(fd, buf, 0, 4096, 0);
  if (read <= 0) {
    return null;
  }
  const text = buf.toString('utf8', 0, read);
  const newline = text.indexOf('\n');
  const firstLine = newline >= 0 ? text.slice(0, newline) : text;
  try {
    const parsed = JSON.parse(firstLine) as unknown;
    if (isPlainObject(parsed)) {
      return parseIsoMs(parsed.created_at ?? parsed.createdAt ?? parsed.timestamp);
    }
  } catch {
  }
  return null;
}

function consumeLines(buffer: Buffer, startOffset: number, eof: boolean, delta: TranscriptDelta): number {
  let cursor = 0;
  while (cursor < buffer.length) {
    const nl = buffer.indexOf(0x0a, cursor);
    const hasNewline = nl !== -1;
    if (!hasNewline && !eof) {
      break;
    }
    const lineEnd = hasNewline ? nl : buffer.length;
    const rawLine = buffer.toString('utf8', cursor, lineEnd).trim();
    if (rawLine.length === 0) {
      cursor = hasNewline ? nl + 1 : buffer.length;
      continue;
    }
    try {
      const parsed = JSON.parse(rawLine) as unknown;
      if (isPlainObject(parsed)) {
        applyTranscriptEntry(delta, parsed);
      }
      cursor = hasNewline ? nl + 1 : buffer.length;
    } catch {
      if (!hasNewline) {
        break;
      }
      cursor = nl + 1;
    }
  }
  return startOffset + cursor;
}

function readBoundedSlice(
  fd: number,
  fileSize: number,
  previousOffset: number,
  maxReadBytes: number,
): TranscriptDelta {
  const reset = fileSize < previousOffset;
  let startOffset = reset ? 0 : Math.max(0, previousOffset);
  if (fileSize === startOffset) {
    return emptyDelta(startOffset, reset);
  }
  const delta = emptyDelta(startOffset, reset);
  if (startOffset === 0 && fileSize > maxReadBytes) {
    delta.sessionStartedAtMs = probeFirstTimestamp(fd);
  }
  if (fileSize - startOffset > maxReadBytes) {
    startOffset = Math.max(0, fileSize - maxReadBytes);
    delta.truncated = true;
  }
  const toRead = Math.min(maxReadBytes, fileSize - startOffset);
  const buf = Buffer.allocUnsafe(toRead);
  const bytesRead = fs.readSync(fd, buf, 0, toRead, startOffset);
  const slice = buf.subarray(0, bytesRead);
  delta.bytesRead = bytesRead;

  let parseStart = 0;
  if (delta.truncated) {
    const firstNl = slice.indexOf(0x0a);
    parseStart = firstNl >= 0 ? firstNl + 1 : slice.length;
  }
  const eof = startOffset + bytesRead >= fileSize;
  delta.nextOffset = consumeLines(slice.subarray(parseStart), startOffset + parseStart, eof, delta);
  return delta;
}

export function readTranscriptIncremental(options: {
  transcriptPath: string | null;
  previousOffset: number;
  maxReadBytes: number;
}): TranscriptDelta {
  const filePath = options.transcriptPath;
  if (!filePath || !path.isAbsolute(filePath)) {
    return emptyDelta(options.previousOffset, false);
  }
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      return emptyDelta(options.previousOffset, false);
    }
    return readBoundedSlice(fd, stat.size, options.previousOffset, options.maxReadBytes);
  } catch {
    return emptyDelta(options.previousOffset, false);
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
      }
    }
  }
}
