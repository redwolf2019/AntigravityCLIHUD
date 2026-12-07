import * as fs from 'node:fs';
import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe, resolveGlobalConfigPath, saveGlobalConfig } from '../config/loader.js';
import { DEFAULT_HUD_CONFIG, isPlainObject } from '../config/schema.js';
import { syncQuotaFromCli } from '../quota/cache.js';
import {
  InstallPaths,
  installStatusLineInSettings,
  installTitleInSettings,
  resolveInstallPaths,
  restoreStatusLineFromBackup,
  setStatusLineEnabled,
} from './settings.js';

export interface InstallOptions {
  sourceRoot: string;
  force?: boolean;
  syncQuota?: boolean;
  installTitle?: boolean;
  paths?: InstallPaths;
  nodeExecPath?: string;
}

export interface InstallOutcome {
  ok: boolean;
  pluginDir: string;
  settingsPath: string;
  configPath: string;
  backupPath?: string | undefined;
  quotaSynced: boolean;
  messages: string[];
}

function copyTree(src: string, dest: string): void {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyTree(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function swapDirectoryAtomic(staging: string, resolvedDest: string): void {
  const backupOld = `${resolvedDest}.old.${process.pid}`;
  fs.rmSync(backupOld, { recursive: true, force: true });
  const hadPrev = fs.existsSync(resolvedDest);
  if (hadPrev) {
    fs.renameSync(resolvedDest, backupOld);
  }
  try {
    fs.renameSync(staging, resolvedDest);
    if (hadPrev) {
      fs.rmSync(backupOld, { recursive: true, force: true });
    }
  } catch (err) {
    if (hadPrev && !fs.existsSync(resolvedDest) && fs.existsSync(backupOld)) {
      fs.renameSync(backupOld, resolvedDest);
    }
    throw err;
  }
}

function stagePluginDirectory(sourceRoot: string, pluginInstallDir: string): void {
  const resolvedSrc = path.resolve(sourceRoot);
  const resolvedDest = path.resolve(pluginInstallDir);
  if (resolvedSrc === resolvedDest) {
    return;
  }
  const items = [
    'package.json',
    'plugin.json',
    'hooks.json',
    'config.example.json',
    'LICENSE',
    'README.md',
    'README_zh.md',
    'assets',
    'dist',
    'bin',
    'skills',
  ];
  const staging = `${resolvedDest}.staging.${process.pid}`;
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });

  try {
    for (const item of items) {
      const srcPath = path.join(resolvedSrc, item);
      if (fs.existsSync(srcPath)) {
        copyTree(srcPath, path.join(staging, item));
      }
    }
    for (const execFile of ['statusline.sh', 'title.sh', 'agy-hud-hook.sh', 'agy-observability-hud.mjs']) {
      const target = path.join(staging, 'bin', execFile);
      if (fs.existsSync(target)) {
        fs.chmodSync(target, 0o755);
      }
    }
    fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
    swapDirectoryAtomic(staging, resolvedDest);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

function ensurePluginEnabledInGeminiConfig(globalConfigJsonPath: string): void {
  const read = readJsonFileSafe(globalConfigJsonPath);
  if (!read.ok || !isPlainObject(read.value)) {
    return;
  }
  const root = { ...read.value };
  if (!isPlainObject(root.plugins)) {
    return;
  }
  const entry = root.plugins['agy-observability-hud'];
  if (isPlainObject(entry) && entry.enabled === false) {
    root.plugins = { ...root.plugins, 'agy-observability-hud': { ...entry, enabled: true } };
    atomicWriteFileSync(globalConfigJsonPath, `${JSON.stringify(root, null, 2)}\n`);
  }
}

function ensureLocalBinSymlink(localBinPath: string, targetCliPath: string): boolean {
  const binDir = path.dirname(localBinPath);
  if (!fs.existsSync(binDir)) {
    return false;
  }
  try {
    const lstat = fs.lstatSync(localBinPath);
    if (!lstat.isSymbolicLink()) {
      return false;
    }
    const existingTarget = fs.readlinkSync(localBinPath);
    if (!existingTarget.includes('agy-observability-hud')) {
      return false;
    }
    fs.unlinkSync(localBinPath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      return false;
    }
  }
  try {
    fs.symlinkSync(targetCliPath, localBinPath);
    return true;
  } catch {
    return false;
  }
}

function writeRuntimeEnvAndDefaultConfig(paths: InstallPaths, nodeBin: string, messages: string[]): string {
  const runtimeEnvPath = path.join(paths.homeDir, 'runtime-env.sh');
  atomicWriteFileSync(runtimeEnvPath, `AGY_HUD_NODE=${JSON.stringify(nodeBin)}\n`);
  const configPath = resolveGlobalConfigPath(paths.homeDir);
  if (!fs.existsSync(configPath)) {
    saveGlobalConfig(DEFAULT_HUD_CONFIG, paths.homeDir);
    messages.push(`Initialized default config at ${configPath}`);
  }
  return configPath;
}

function finalizeOptionalExtras(
  paths: InstallPaths,
  syncQuotaOpt: boolean | undefined,
  messages: string[],
): boolean {
  ensurePluginEnabledInGeminiConfig(paths.globalConfigJsonPath);
  const cliTarget = path.join(paths.pluginInstallDir, 'bin', 'agy-observability-hud.mjs');
  if (ensureLocalBinSymlink(paths.localBinPath, cliTarget)) {
    messages.push(`Linked CLI command at ${paths.localBinPath}`);
  }
  if (syncQuotaOpt !== true) {
    return false;
  }
  const syncRes = syncQuotaFromCli({ cacheDir: path.join(paths.homeDir, 'cache'), nowMs: Date.now() });
  messages.push(
    syncRes.ok ? 'Synced live quota cache from agy /quota' : `Quota pre-sync skipped: ${syncRes.error ?? 'unavailable'}`,
  );
  return syncRes.ok;
}

export function installHud(options: InstallOptions): InstallOutcome {
  const paths = options.paths ?? resolveInstallPaths();
  const messages: string[] = [];

  if (!fs.existsSync(path.join(options.sourceRoot, 'dist', 'cli', 'index.js'))) {
    return {
      ok: false,
      pluginDir: paths.pluginInstallDir,
      settingsPath: paths.settingsPath,
      configPath: resolveGlobalConfigPath(paths.homeDir),
      quotaSynced: false,
      messages: ['Build artifacts missing (dist/cli/index.js). Run npm run build first.'],
    };
  }

  stagePluginDirectory(options.sourceRoot, paths.pluginInstallDir);
  messages.push(`Staged plugin to ${paths.pluginInstallDir}`);
  const configPath = writeRuntimeEnvAndDefaultConfig(paths, options.nodeExecPath ?? process.execPath, messages);

  const statuslineCmd = path.join(paths.pluginInstallDir, 'bin', 'statusline.sh');
  const settingsRes = installStatusLineInSettings({
    paths,
    commandPath: statuslineCmd,
    force: options.force === true,
  });
  messages.push(settingsRes.message);
  if (!settingsRes.ok) {
    return { ok: false, pluginDir: paths.pluginInstallDir, settingsPath: paths.settingsPath, configPath, quotaSynced: false, messages };
  }

  if (options.installTitle !== false) {
    const titleCmd = path.join(paths.pluginInstallDir, 'bin', 'title.sh');
    const titleRes = installTitleInSettings({ paths, commandPath: titleCmd, force: options.force === true });
    messages.push(titleRes.message);
  }

  const quotaSynced = finalizeOptionalExtras(paths, options.syncQuota, messages);
  return {
    ok: true,
    pluginDir: paths.pluginInstallDir,
    settingsPath: paths.settingsPath,
    configPath,
    backupPath: settingsRes.backupPath,
    quotaSynced,
    messages,
  };
}

export function uninstallHud(options?: { paths?: InstallPaths; purgeData?: boolean }): InstallOutcome {
  const paths = options?.paths ?? resolveInstallPaths();
  const messages: string[] = [];
  const restoreRes = restoreStatusLineFromBackup(paths);
  messages.push(restoreRes.message);

  if (fs.existsSync(paths.pluginInstallDir)) {
    fs.rmSync(paths.pluginInstallDir, { recursive: true, force: true });
    messages.push(`Removed plugin directory ${paths.pluginInstallDir}`);
  }
  try {
    const lstat = fs.lstatSync(paths.localBinPath);
    if (lstat.isSymbolicLink() && fs.readlinkSync(paths.localBinPath).includes('agy-observability-hud')) {
      fs.unlinkSync(paths.localBinPath);
      messages.push(`Removed CLI symlink ${paths.localBinPath}`);
    }
  } catch {
  }
  if (options?.purgeData && fs.existsSync(paths.homeDir)) {
    fs.rmSync(paths.homeDir, { recursive: true, force: true });
    messages.push(`Purged HUD data directory ${paths.homeDir}`);
  }

  return {
    ok: restoreRes.ok,
    pluginDir: paths.pluginInstallDir,
    settingsPath: paths.settingsPath,
    configPath: resolveGlobalConfigPath(paths.homeDir),
    backupPath: restoreRes.backupPath,
    quotaSynced: false,
    messages,
  };
}

export function toggleHud(enabled: boolean, paths = resolveInstallPaths()): InstallOutcome {
  const res = setStatusLineEnabled(paths, enabled);
  return {
    ok: res.ok,
    pluginDir: paths.pluginInstallDir,
    settingsPath: paths.settingsPath,
    configPath: resolveGlobalConfigPath(paths.homeDir),
    backupPath: res.backupPath,
    quotaSynced: false,
    messages: [res.message],
  };
}
