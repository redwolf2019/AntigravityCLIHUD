import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';
import { GitWorkspaceInfo } from './types.js';

interface GitCacheEntry {
  updatedAtMs: number;
  info: GitWorkspaceInfo;
}

interface McpCacheEntry {
  updatedAtMs: number;
  count: number;
}

function findGitLocation(startDir: string): { repoRoot: string; gitDir: string } | null {
  let current = path.resolve(startDir);
  for (let depth = 0; depth < 32; depth += 1) {
    const candidate = path.join(current, '.git');
    try {
      const stat = fs.statSync(candidate);
      if (stat.isDirectory()) {
        return { repoRoot: current, gitDir: candidate };
      }
      if (stat.isFile()) {
        const text = fs.readFileSync(candidate, 'utf8').trim();
        const match = /^gitdir:\s*(.+)$/i.exec(text);
        if (match?.[1]) {
          return { repoRoot: current, gitDir: path.resolve(current, match[1].trim()) };
        }
      }
    } catch {
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

function readBranchFromHead(gitDir: string): { branch: string | null; detached: boolean } {
  try {
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (head.startsWith('ref:')) {
      const refTarget = head.slice(4).trim();
      const prefix = 'refs/heads/';
      return {
        branch: refTarget.startsWith(prefix) ? refTarget.slice(prefix.length) : refTarget,
        detached: false,
      };
    }
    if (head.length >= 7) {
      return { branch: head.slice(0, 7), detached: true };
    }
  } catch {
  }
  return { branch: null, detached: false };
}

function checkGitDirty(repoRoot: string): boolean | null {
  try {
    const out = execFileSync('git', ['-C', repoRoot, 'status', '--porcelain', '--untracked-files=normal'], {
      timeout: 80,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim().length > 0;
  } catch {
    return null;
  }
}

function buildFreshGitInfo(
  targetDir: string,
  fallbackName: string,
  stdinBranch: string | null,
  stdinDirty: boolean | null,
): GitWorkspaceInfo {
  const gitLoc = findGitLocation(targetDir);
  if (!gitLoc) {
    return {
      isRepo: false,
      repoRoot: null,
      projectName: fallbackName,
      branch: stdinBranch,
      dirty: stdinDirty,
      detached: false,
    };
  }
  const head = readBranchFromHead(gitLoc.gitDir);
  return {
    isRepo: true,
    repoRoot: gitLoc.repoRoot,
    projectName: path.basename(gitLoc.repoRoot) || fallbackName,
    branch: stdinBranch ?? head.branch,
    dirty: stdinDirty ?? checkGitDirty(gitLoc.repoRoot),
    detached: head.detached,
  };
}

function isValidGitCacheEntry(entry: unknown): entry is GitCacheEntry {
  return (
    isPlainObject(entry) &&
    typeof entry.updatedAtMs === 'number' &&
    Number.isFinite(entry.updatedAtMs) &&
    isPlainObject(entry.info) &&
    typeof entry.info.isRepo === 'boolean' &&
    typeof entry.info.projectName === 'string'
  );
}

function isValidMcpCacheEntry(entry: unknown): entry is McpCacheEntry {
  return (
    isPlainObject(entry) &&
    typeof entry.updatedAtMs === 'number' &&
    Number.isFinite(entry.updatedAtMs) &&
    typeof entry.count === 'number' &&
    Number.isFinite(entry.count)
  );
}

export function resolveGitWorkspace(options: {
  cwd: string | null;
  projectDir: string | null;
  stdinBranch: string | null;
  stdinDirty: boolean | null;
  cacheDir: string;
  ttlSeconds: number;
  nowMs: number;
}): GitWorkspaceInfo {
  const targetDir = options.cwd ?? options.projectDir;
  const fallbackName = targetDir ? path.basename(targetDir) || targetDir : 'unknown';

  if (options.stdinBranch !== null && options.stdinDirty !== null) {
    return {
      isRepo: true,
      repoRoot: options.projectDir ?? targetDir,
      projectName: fallbackName,
      branch: options.stdinBranch,
      dirty: options.stdinDirty,
      detached: false,
    };
  }
  if (!targetDir) {
    return { isRepo: false, repoRoot: null, projectName: 'unknown', branch: null, dirty: null, detached: false };
  }

  const cachePath = path.join(options.cacheDir, 'git-cache.json');
  const cacheMap = loadCacheMap<GitCacheEntry>(cachePath);
  const rawCached = Object.prototype.hasOwnProperty.call(cacheMap, targetDir) ? cacheMap[targetDir] : undefined;
  if (isValidGitCacheEntry(rawCached) && options.ttlSeconds > 0 && options.nowMs - rawCached.updatedAtMs < options.ttlSeconds * 1000) {
    return {
      ...rawCached.info,
      branch: options.stdinBranch ?? rawCached.info.branch,
      dirty: options.stdinDirty ?? rawCached.info.dirty,
    };
  }

  const info = buildFreshGitInfo(targetDir, fallbackName, options.stdinBranch, options.stdinDirty);
  cacheMap[targetDir] = { updatedAtMs: options.nowMs, info };
  pruneAndSaveCacheMap(cachePath, cacheMap, 32);
  return info;
}

function countMcpEntries(filePath: string): number {
  const parsed = readJsonFileSafe(filePath);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    return 0;
  }
  const servers = parsed.value.mcpServers;
  if (isPlainObject(servers)) {
    return Object.keys(servers).length;
  }
  return 0;
}

export function resolveMcpCount(options: {
  cwd: string | null;
  projectDir: string | null;
  explicitCount: number | null;
  cacheDir: string;
  ttlSeconds: number;
  nowMs: number;
  geminiConfigDir?: string;
}): number {
  if (options.explicitCount !== null && options.explicitCount >= 0) {
    return Math.round(options.explicitCount);
  }
  const cacheKey = options.projectDir ? path.resolve(options.projectDir) : options.cwd ? path.resolve(options.cwd) : '__global__';
  const cachePath = path.join(options.cacheDir, 'mcp-cache.json');
  const cacheMap = loadCacheMap<McpCacheEntry>(cachePath);
  const rawCached = Object.prototype.hasOwnProperty.call(cacheMap, cacheKey) ? cacheMap[cacheKey] : undefined;
  if (isValidMcpCacheEntry(rawCached) && options.ttlSeconds > 0 && options.nowMs - rawCached.updatedAtMs < options.ttlSeconds * 1000) {
    return rawCached.count;
  }

  const globalDir = options.geminiConfigDir ?? path.join(os.homedir(), '.gemini', 'config');
  const candidates = new Set<string>([path.resolve(globalDir, 'mcp_config.json')]);
  for (const base of [options.projectDir, options.cwd]) {
    if (base) {
      candidates.add(path.resolve(base, '.agents', 'mcp_config.json'));
      candidates.add(path.resolve(base, '.agent', 'mcp_config.json'));
    }
  }
  let count = 0;
  for (const filePath of candidates) {
    count += countMcpEntries(filePath);
  }
  cacheMap[cacheKey] = { updatedAtMs: options.nowMs, count };
  pruneAndSaveCacheMap(cachePath, cacheMap, 32);
  return count;
}

function loadCacheMap<T>(filePath: string): Record<string, T> {
  const read = readJsonFileSafe(filePath);
  if (!read.ok || !isPlainObject(read.value)) {
    return {};
  }
  return read.value as Record<string, T>;
}

function pruneAndSaveCacheMap<T>(filePath: string, map: Record<string, T>, maxEntries: number): void {
  const keys = Object.keys(map);
  if (keys.length > maxEntries) {
    for (const staleKey of keys.slice(0, keys.length - maxEntries)) {
      delete map[staleKey];
    }
  }
  try {
    atomicWriteFileSync(filePath, JSON.stringify(map));
  } catch {
  }
}
