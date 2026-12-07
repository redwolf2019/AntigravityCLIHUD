import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';

export interface QuotaCacheRecord {
  updatedAtMs: number;
  raw: unknown;
}

export function resolveQuotaCachePath(cacheDir: string): string {
  return path.join(cacheDir, 'quota-cache.json');
}

const MAX_VALID_TIMESTAMP_MS = 8.64e15;

export function readQuotaCache(
  cacheDir: string,
  ttlSeconds: number,
  nowMs: number,
): QuotaCacheRecord | null {
  if (ttlSeconds <= 0) {
    return null;
  }
  const read = readJsonFileSafe(resolveQuotaCachePath(cacheDir));
  if (!read.ok || !isPlainObject(read.value)) {
    return null;
  }
  const updatedAtMs = read.value.updatedAtMs;
  if (
    typeof updatedAtMs !== 'number' ||
    !Number.isFinite(updatedAtMs) ||
    updatedAtMs <= 0 ||
    updatedAtMs > MAX_VALID_TIMESTAMP_MS
  ) {
    return null;
  }
  if (nowMs - updatedAtMs > ttlSeconds * 1000) {
    return null;
  }
  return { updatedAtMs, raw: read.value.raw };
}

export function writeQuotaCache(cacheDir: string, raw: unknown, nowMs: number): string {
  const target = resolveQuotaCachePath(cacheDir);
  const payload: QuotaCacheRecord = { updatedAtMs: nowMs, raw };
  atomicWriteFileSync(target, `${JSON.stringify(payload, null, 2)}\n`);
  return target;
}

export function resolveAgyBinaryPath(): string | null {
  const candidates = [
    process.env.AGY_BIN?.trim(),
    path.join(os.homedir(), '.local', 'bin', 'agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const resolved = execFileSync('which', ['agy'], {
      timeout: 500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (resolved.length > 0) {
      return resolved;
    }
  } catch {
  }
  return null;
}

export function syncQuotaFromCli(options: {
  cacheDir: string;
  nowMs: number;
  timeoutMs?: number;
}): { ok: boolean; cachePath?: string; error?: string; raw?: unknown } {
  const agyBin = resolveAgyBinaryPath();
  if (!agyBin) {
    return { ok: false, error: 'agy binary not found in PATH or ~/.local/bin/agy' };
  }
  try {
    const stdout = execFileSync(agyBin, ['-p', '/quota', '--output-format', 'json'], {
      timeout: options.timeoutMs ?? 15000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(stdout) as unknown;
    const raw =
      isPlainObject(parsed) && isPlainObject(parsed.command) && parsed.command.data !== undefined
        ? parsed.command.data
        : parsed;
    const cachePath = writeQuotaCache(options.cacheDir, raw, options.nowMs);
    return { ok: true, cachePath, raw };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
