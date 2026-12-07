import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  DEFAULT_HUD_CONFIG,
  HudConfig,
  isPlainObject,
  normalizeHudConfig,
} from './schema.js';

export interface LoadedConfigResult {
  config: HudConfig;
  homeDir: string;
  globalConfigPath: string;
  projectConfigPath: string | null;
  warnings: string[];
}

export type JsonReadResult =
  | { ok: true; value: unknown }
  | { ok: false; missing: boolean; error?: string };

export function stripUtf8Bom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

export function resolveHudHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.AGY_HUD_HOME?.trim();
  if (custom && custom.length > 0) {
    return path.resolve(custom);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'agy-observability-hud');
}

export function resolveGlobalConfigPath(homeDir?: string): string {
  return path.join(homeDir ?? resolveHudHomeDir(), 'config.json');
}

export function readJsonFileSafe(filePath: string): JsonReadResult {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return { ok: true, value: JSON.parse(stripUtf8Bom(raw)) as unknown };
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { ok: false, missing: true };
    }
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, missing: false, error: message };
  }
}

export function atomicWriteFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}.${Math.random().toString(36).slice(2, 10)}`;
  const tempPath = `${targetPath}.tmp.${suffix}`;
  try {
    fs.writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
    }
    throw err;
  }
}

export function loadEffectiveConfig(options?: {
  homeDir?: string | undefined;
  projectDir?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}): LoadedConfigResult {
  const homeDir = options?.homeDir ?? resolveHudHomeDir(options?.env);
  const globalConfigPath = resolveGlobalConfigPath(homeDir);
  const warnings: string[] = [];
  let config = normalizeHudConfig(DEFAULT_HUD_CONFIG);

  const globalRead = readJsonFileSafe(globalConfigPath);
  if (globalRead.ok) {
    config = normalizeHudConfig(globalRead.value, config);
  } else if (!globalRead.missing) {
    warnings.push(`Invalid global config at ${globalConfigPath}: ${globalRead.error ?? 'unknown'}`);
  }

  let projectConfigPath: string | null = null;
  if (options?.projectDir && options.projectDir.trim().length > 0) {
    const candidates = [
      path.join(options.projectDir, '.agy-observability-hud.json'),
      path.join(options.projectDir, '.agents', 'agy-observability-hud.json'),
    ];
    for (const candidate of candidates) {
      const projRead = readJsonFileSafe(candidate);
      if (projRead.ok) {
        config = normalizeHudConfig(projRead.value, config);
        projectConfigPath = candidate;
        break;
      }
      if (!projRead.missing) {
        warnings.push(`Invalid project config at ${candidate}: ${projRead.error ?? 'unknown'}`);
      }
    }
  }

  return { config, homeDir, globalConfigPath, projectConfigPath, warnings };
}

export function saveGlobalConfig(config: HudConfig, homeDir?: string): string {
  const target = resolveGlobalConfigPath(homeDir);
  const normalized = normalizeHudConfig(config);
  atomicWriteFileSync(target, `${JSON.stringify(normalized, null, 2)}\n`);
  return target;
}

function parseOverrideValue(raw: string): unknown {
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    return Number(raw);
  }
  return raw;
}

function setNestedKey(target: Record<string, unknown>, keyPath: string[], value: unknown): boolean {
  let cursor: Record<string, unknown> = target;
  for (let idx = 0; idx < keyPath.length - 1; idx += 1) {
    const segment = keyPath[idx];
    if (!segment || segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
      return false;
    }
    const existing = cursor[segment];
    if (!isPlainObject(existing)) {
      cursor[segment] = {};
    }
    cursor = cursor[segment] as Record<string, unknown>;
  }
  const leaf = keyPath[keyPath.length - 1];
  if (!leaf || leaf === '__proto__' || leaf === 'constructor' || leaf === 'prototype') {
    return false;
  }
  cursor[leaf] = value;
  return true;
}

export function applyConfigOverrides(
  base: HudConfig,
  assignments: string[],
): { config: HudConfig; changedKeys: string[]; errors: string[] } {
  const draft = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  const changedKeys: string[] = [];
  const errors: string[] = [];

  for (const item of assignments) {
    const eqIndex = item.indexOf('=');
    if (eqIndex <= 0) {
      errors.push(`Invalid assignment "${item}"; expected key=value`);
      continue;
    }
    const key = item.slice(0, eqIndex).trim();
    const rawVal = item.slice(eqIndex + 1).trim();
    const parts = key.split('.').filter((part) => part.length > 0);
    if (parts.length === 0 || !setNestedKey(draft, parts, parseOverrideValue(rawVal))) {
      errors.push(`Invalid key "${key}"`);
      continue;
    }
    changedKeys.push(key);
  }

  return { config: normalizeHudConfig(draft, base), changedKeys, errors };
}
