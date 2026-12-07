import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { atomicWriteFileSync, readJsonFileSafe } from '../config/loader.js';
import { isPlainObject } from '../config/schema.js';

export interface InstallPaths {
  homeDir: string;
  antigravityDir: string;
  settingsPath: string;
  geminiConfigDir: string;
  pluginInstallDir: string;
  globalConfigJsonPath: string;
  backupsDir: string;
  previousStatusLinePath: string;
  previousTitlePath: string;
  localBinPath: string;
}

export interface PreviousStatusLineRecord {
  hadKey: boolean;
  value: unknown;
  backedUpAtIso: string;
}

export interface SettingsActionResult {
  ok: boolean;
  changed: boolean;
  message: string;
  backupPath?: string | undefined;
}

export function resolveInstallPaths(options?: {
  hudHomeDir?: string;
  antigravityDir?: string;
  geminiConfigDir?: string;
  localBinDir?: string;
}): InstallPaths {
  const home = os.homedir();
  const antigravityDir = options?.antigravityDir ?? path.join(home, '.gemini', 'antigravity-cli');
  const hudHomeDir = options?.hudHomeDir ?? path.join(antigravityDir, 'agy-observability-hud');
  const geminiConfigDir = options?.geminiConfigDir ?? path.join(home, '.gemini', 'config');
  const backupsDir = path.join(hudHomeDir, 'backups');
  const localBinDir = options?.localBinDir ?? path.join(home, '.local', 'bin');

  return {
    homeDir: hudHomeDir,
    antigravityDir,
    settingsPath: path.join(antigravityDir, 'settings.json'),
    geminiConfigDir,
    pluginInstallDir: path.join(geminiConfigDir, 'plugins', 'agy-observability-hud'),
    globalConfigJsonPath: path.join(geminiConfigDir, 'config.json'),
    backupsDir,
    previousStatusLinePath: path.join(backupsDir, 'previous-statusline.json'),
    previousTitlePath: path.join(backupsDir, 'previous-title.json'),
    localBinPath: path.join(localBinDir, 'agy-observability-hud'),
  };
}

export function isOurManagedCommand(value: unknown): boolean {
  if (!isPlainObject(value)) {
    return false;
  }
  return typeof value.command === 'string' && value.command.includes('agy-observability-hud');
}

export function isOurStatusLine(value: unknown): boolean {
  return isOurManagedCommand(value);
}

function readSettingsForMutation(settingsPath: string): {
  ok: true;
  existed: boolean;
  rawText: string;
  obj: Record<string, unknown>;
} | {
  ok: false;
  error: string;
} {
  const read = readJsonFileSafe(settingsPath);
  if (read.ok) {
    if (!isPlainObject(read.value)) {
      return { ok: false, error: `${settingsPath} must contain a JSON object` };
    }
    const rawText = fs.readFileSync(settingsPath, 'utf8');
    return { ok: true, existed: true, rawText, obj: { ...read.value } };
  }
  if (read.missing) {
    return { ok: true, existed: false, rawText: '{}\n', obj: {} };
  }
  return { ok: false, error: `Refusing to modify unparseable ${settingsPath}: ${read.error ?? 'invalid JSON'}` };
}

function writeSettingsBackup(backupsDir: string, rawText: string, nowMs: number): string {
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupsDir, `settings.${stamp}.json`);
  atomicWriteFileSync(backupPath, rawText);
  return backupPath;
}

export function installStatusLineInSettings(options: {
  paths: InstallPaths;
  commandPath: string;
  force: boolean;
  nowMs?: number;
}): SettingsActionResult {
  const nowMs = options.nowMs ?? Date.now();
  const loaded = readSettingsForMutation(options.paths.settingsPath);
  if (!loaded.ok) {
    return { ok: false, changed: false, message: loaded.error };
  }
  const existing = loaded.obj.statusLine;
  const hasExistingThirdParty = existing !== undefined && existing !== null && !isOurStatusLine(existing);
  if (hasExistingThirdParty && !options.force && !fs.existsSync(options.paths.previousStatusLinePath)) {
    return {
      ok: false,
      changed: false,
      message: `Existing third-party statusLine detected in ${options.paths.settingsPath}. Re-run with --force to back it up and install agy-observability-hud.`,
    };
  }

  let backupPath: string | undefined;
  if (loaded.existed) {
    backupPath = writeSettingsBackup(options.paths.backupsDir, loaded.rawText, nowMs);
  }
  if (!fs.existsSync(options.paths.previousStatusLinePath)) {
    const prevRecord: PreviousStatusLineRecord = {
      hadKey: Object.prototype.hasOwnProperty.call(loaded.obj, 'statusLine'),
      value: existing ?? null,
      backedUpAtIso: new Date(nowMs).toISOString(),
    };
    atomicWriteFileSync(options.paths.previousStatusLinePath, `${JSON.stringify(prevRecord, null, 2)}\n`);
  }

  loaded.obj.statusLine = {
    type: 'command',
    command: options.commandPath,
    enabled: true,
    padding: 0,
    stack_with_default: false,
  };
  atomicWriteFileSync(options.paths.settingsPath, `${JSON.stringify(loaded.obj, null, 2)}\n`);
  return {
    ok: true,
    changed: true,
    message: `Configured statusLine in ${options.paths.settingsPath}`,
    backupPath,
  };
}

export function installTitleInSettings(options: {
  paths: InstallPaths;
  commandPath: string;
  force: boolean;
  nowMs?: number;
}): SettingsActionResult {
  const nowMs = options.nowMs ?? Date.now();
  const loaded = readSettingsForMutation(options.paths.settingsPath);
  if (!loaded.ok) {
    return { ok: false, changed: false, message: loaded.error };
  }
  const existing = loaded.obj.title;
  const hasThirdParty = existing !== undefined && existing !== null && !isOurManagedCommand(existing);
  if (hasThirdParty && !options.force && !fs.existsSync(options.paths.previousTitlePath)) {
    return {
      ok: true,
      changed: false,
      message: `Existing third-party title command left untouched in ${options.paths.settingsPath} (pass --force to replace)`,
    };
  }
  if (!fs.existsSync(options.paths.previousTitlePath)) {
    const prevRecord: PreviousStatusLineRecord = {
      hadKey: Object.prototype.hasOwnProperty.call(loaded.obj, 'title'),
      value: existing ?? null,
      backedUpAtIso: new Date(nowMs).toISOString(),
    };
    atomicWriteFileSync(options.paths.previousTitlePath, `${JSON.stringify(prevRecord, null, 2)}\n`);
  }
  loaded.obj.title = {
    type: 'command',
    command: options.commandPath,
    enabled: true,
  };
  atomicWriteFileSync(options.paths.settingsPath, `${JSON.stringify(loaded.obj, null, 2)}\n`);
  return { ok: true, changed: true, message: `Configured terminal title in ${options.paths.settingsPath}` };
}

export function setStatusLineEnabled(paths: InstallPaths, enabled: boolean, nowMs = Date.now()): SettingsActionResult {
  const loaded = readSettingsForMutation(paths.settingsPath);
  if (!loaded.ok) {
    return { ok: false, changed: false, message: loaded.error };
  }
  if (!isOurStatusLine(loaded.obj.statusLine)) {
    return {
      ok: false,
      changed: false,
      message: `agy-observability-hud is not currently configured as statusLine in ${paths.settingsPath}`,
    };
  }
  const backupPath = loaded.existed ? writeSettingsBackup(paths.backupsDir, loaded.rawText, nowMs) : undefined;
  loaded.obj.statusLine = { ...(loaded.obj.statusLine as Record<string, unknown>), enabled };
  if (isOurManagedCommand(loaded.obj.title)) {
    loaded.obj.title = { ...(loaded.obj.title as Record<string, unknown>), enabled };
  }
  atomicWriteFileSync(paths.settingsPath, `${JSON.stringify(loaded.obj, null, 2)}\n`);
  return {
    ok: true,
    changed: true,
    message: `${enabled ? 'Enabled' : 'Disabled'} statusLine in ${paths.settingsPath}`,
    backupPath,
  };
}

function restoreSingleSettingKey(
  obj: Record<string, unknown>,
  key: 'statusLine' | 'title',
  backupRecordPath: string,
): { changed: boolean; cleanupPath: string | null } {
  const prevRead = readJsonFileSafe(backupRecordPath);
  if (prevRead.ok && isPlainObject(prevRead.value)) {
    const rec = prevRead.value as Partial<PreviousStatusLineRecord>;
    if (rec.hadKey === false) {
      delete obj[key];
    } else {
      obj[key] = rec.value ?? null;
    }
    return { changed: true, cleanupPath: backupRecordPath };
  }
  if (isOurManagedCommand(obj[key])) {
    delete obj[key];
    return { changed: true, cleanupPath: null };
  }
  return { changed: false, cleanupPath: null };
}

export function restoreStatusLineFromBackup(paths: InstallPaths, nowMs = Date.now()): SettingsActionResult {
  const loaded = readSettingsForMutation(paths.settingsPath);
  if (!loaded.ok) {
    return { ok: false, changed: false, message: loaded.error };
  }
  if (!loaded.existed) {
    return { ok: true, changed: false, message: 'No settings.json to restore' };
  }
  const backupPath = writeSettingsBackup(paths.backupsDir, loaded.rawText, nowMs);
  const slRes = restoreSingleSettingKey(loaded.obj, 'statusLine', paths.previousStatusLinePath);
  const titleRes = restoreSingleSettingKey(loaded.obj, 'title', paths.previousTitlePath);
  if (slRes.changed || titleRes.changed) {
    atomicWriteFileSync(paths.settingsPath, `${JSON.stringify(loaded.obj, null, 2)}\n`);
    for (const p of [slRes.cleanupPath, titleRes.cleanupPath]) {
      if (p) {
        try {
          fs.unlinkSync(p);
        } catch {
        }
      }
    }
    return { ok: true, changed: true, message: `Restored previous settings in ${paths.settingsPath}`, backupPath };
  }
  return { ok: true, changed: false, message: 'Third-party statusLine left untouched', backupPath };
}
