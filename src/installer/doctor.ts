import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadEffectiveConfig, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';
import { readPricingCache } from '../metrics/pricing-cache.js';
import { readQuotaCache, resolveAgyBinaryPath } from '../quota/cache.js';
import { resolveSessionsDir } from '../session/store.js';
import { InstallPaths, isOurManagedCommand, isOurStatusLine, resolveInstallPaths } from './settings.js';

export interface DoctorCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

function checkNodeRuntime(): DoctorCheck {
  const major = Number(process.versions.node.split('.')[0] ?? '0');
  if (major >= 20) {
    return { name: 'node', status: 'pass', detail: `v${process.versions.node} (${process.execPath})` };
  }
  return { name: 'node', status: 'fail', detail: `v${process.versions.node} (< 20.0.0)` };
}

function checkAgyCli(pluginDir: string): DoctorCheck[] {
  const agy = resolveAgyBinaryPath();
  if (!agy) {
    return [{ name: 'agy', status: 'warn', detail: 'agy binary not found' }];
  }
  const checks: DoctorCheck[] = [];
  try {
    const version = execFileSync(agy, ['--version'], { timeout: 3000, encoding: 'utf8' }).trim();
    checks.push({ name: 'agy', status: 'pass', detail: `${version} (${agy})` });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    checks.push({ name: 'agy', status: 'warn', detail: `agy --version failed: ${msg}` });
  }
  if (fs.existsSync(pluginDir)) {
    try {
      execFileSync(agy, ['plugin', 'validate', pluginDir, '--strict'], { timeout: 5000, encoding: 'utf8' });
      checks.push({ name: 'plugin-validate', status: 'pass', detail: `${pluginDir} passed strict validation` });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      checks.push({ name: 'plugin-validate', status: 'fail', detail: msg });
    }
  } else {
    checks.push({ name: 'plugin-validate', status: 'warn', detail: `Plugin not installed at ${pluginDir}` });
  }
  return checks;
}

function checkSettingsStatusLine(paths: InstallPaths): DoctorCheck {
  const read = readJsonFileSafe(paths.settingsPath);
  if (!read.ok) {
    return {
      name: 'settings',
      status: read.missing ? 'warn' : 'fail',
      detail: read.missing ? `${paths.settingsPath} missing` : `Unparseable ${paths.settingsPath}: ${read.error ?? ''}`,
    };
  }
  if (!isPlainObject(read.value)) {
    return { name: 'settings', status: 'fail', detail: `${paths.settingsPath} root is not an object` };
  }
  const sl = read.value.statusLine;
  if (!isOurStatusLine(sl)) {
    return { name: 'settings', status: 'warn', detail: 'statusLine is not pointing to agy-observability-hud' };
  }
  const obj = sl as Record<string, unknown>;
  const cmd = String(obj.command);
  const exists = fs.existsSync(cmd);
  const enabled = obj.enabled !== false;
  if (!exists) {
    return { name: 'settings', status: 'fail', detail: `statusLine command missing on disk: ${cmd}` };
  }
  return {
    name: 'settings',
    status: enabled ? 'pass' : 'warn',
    detail: `statusLine ${enabled ? 'enabled' : 'disabled'} -> ${cmd}`,
  };
}

function checkSettingsTitle(paths: InstallPaths): DoctorCheck {
  const read = readJsonFileSafe(paths.settingsPath);
  if (!read.ok || !isPlainObject(read.value)) {
    return { name: 'title', status: 'warn', detail: 'Unable to inspect title setting' };
  }
  const title = read.value.title;
  if (!isOurManagedCommand(title)) {
    return { name: 'title', status: 'pass', detail: 'Custom or unset (optional official terminal title channel)' };
  }
  const obj = title as Record<string, unknown>;
  const cmd = String(obj.command);
  const exists = fs.existsSync(cmd);
  const enabled = obj.enabled !== false;
  if (!exists) {
    return { name: 'title', status: 'fail', detail: `title command missing on disk: ${cmd}` };
  }
  return { name: 'title', status: enabled ? 'pass' : 'warn', detail: `title ${enabled ? 'enabled' : 'disabled'} -> ${cmd}` };
}

export function runDoctor(options?: { paths?: InstallPaths; projectDir?: string }): DoctorReport {
  const paths = options?.paths ?? resolveInstallPaths();
  const checks: DoctorCheck[] = [
    checkNodeRuntime(),
    ...checkAgyCli(paths.pluginInstallDir),
    checkSettingsStatusLine(paths),
    checkSettingsTitle(paths),
  ];

  const loaded = loadEffectiveConfig({ homeDir: paths.homeDir, projectDir: options?.projectDir });
  checks.push({
    name: 'config',
    status: loaded.warnings.length > 0 ? 'warn' : 'pass',
    detail: loaded.warnings.length > 0 ? loaded.warnings.join('; ') : `${loaded.globalConfigPath} (${loaded.config.mode}/${loaded.config.language})`,
  });

  const nowMs = Date.now();
  const cacheDir = path.join(paths.homeDir, 'cache');
  const quota = readQuotaCache(cacheDir, loaded.config.cache.quotaTtlSeconds, nowMs);
  checks.push({
    name: 'quota-cache',
    status: 'pass',
    detail: quota
      ? `Fresh optional cache (${new Date(quota.updatedAtMs).toISOString()})`
      : 'Passive mode: consuming native stdin.quota (zero background agy calls)',
  });

  const pricing = readPricingCache(cacheDir, loaded.config.cache.pricingTtlSeconds, nowMs);
  checks.push({
    name: 'pricing-cache',
    status: pricing ? 'pass' : 'warn',
    detail: pricing
      ? `Fresh LiteLLM cache (${pricing.modelCount} models, ${new Date(pricing.updatedAtMs).toISOString()})`
      : 'No non-expired pricing cache (run sync-pricing to enable LiteLLM model rates)',
  });

  const sessDir = resolveSessionsDir(paths.homeDir);
  const sessCount = fs.existsSync(sessDir)
    ? fs.readdirSync(sessDir).filter((f) => f.endsWith('.json')).length
    : 0;
  checks.push({ name: 'sessions', status: 'pass', detail: `${sessCount} stored session(s) in ${sessDir}` });

  const ok = checks.every((c) => c.status !== 'fail');
  return { ok, checks };
}
