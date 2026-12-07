import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { installHud, toggleHud, uninstallHud } from '../src/installer/install.js';
import { resolveInstallPaths } from '../src/installer/settings.js';
import { createTempWorkspace } from './helpers.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function makePaths(ws: ReturnType<typeof createTempWorkspace>) {
  return resolveInstallPaths({
    hudHomeDir: ws.hudHomeDir,
    antigravityDir: ws.antigravityDir,
    geminiConfigDir: ws.geminiConfigDir,
    localBinDir: ws.localBinDir,
  });
}

function testBackupToggleAndRestore(): void {
  const ws = createTempWorkspace();
  try {
    const paths = makePaths(ws);
    const initialSettings = { model: 'Orchestrator (Carbon)', theme: 'terminal', customKey: 42 };
    fs.writeFileSync(paths.settingsPath, JSON.stringify(initialSettings, null, 2));

    const first = installHud({ sourceRoot: repoRoot, paths });
    assert.equal(first.ok, true);
    assert.equal(first.quotaSynced, false);
    assert.ok(first.backupPath && fs.existsSync(first.backupPath));
    assert.ok(fs.existsSync(path.join(paths.pluginInstallDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(paths.pluginInstallDir, 'bin', 'title.sh')));

    assert.equal(installHud({ sourceRoot: repoRoot, paths }).ok, true);
    assert.equal(toggleHud(false, paths).ok, true);
    const disabled = JSON.parse(fs.readFileSync(paths.settingsPath, 'utf8')) as {
      statusLine: { enabled: boolean };
      title: { enabled: boolean };
    };
    assert.equal(disabled.statusLine.enabled, false);
    assert.equal(disabled.title.enabled, false);
    assert.equal(toggleHud(true, paths).ok, true);

    assert.equal(uninstallHud({ paths }).ok, true);
    const restored = JSON.parse(fs.readFileSync(paths.settingsPath, 'utf8')) as Record<string, unknown>;
    assert.deepEqual(restored, initialSettings);
    assert.equal(fs.existsSync(paths.pluginInstallDir), false);
  } finally {
    ws.cleanup();
  }
}

function testThirdPartyHudProtection(): void {
  const ws = createTempWorkspace();
  try {
    const paths = makePaths(ws);
    const thirdParty = { type: 'command', command: '/usr/local/bin/other-hud', enabled: true };
    const thirdPartyTitle = { type: 'command', command: '/usr/local/bin/other-title', enabled: true };
    fs.writeFileSync(paths.settingsPath, JSON.stringify({ statusLine: thirdParty, title: thirdPartyTitle, keepMe: true }, null, 2));

    assert.equal(installHud({ sourceRoot: repoRoot, force: false, paths }).ok, false);
    const stillThirdParty = JSON.parse(fs.readFileSync(paths.settingsPath, 'utf8')) as { statusLine: unknown; title: unknown };
    assert.deepEqual(stillThirdParty.statusLine, thirdParty);
    assert.deepEqual(stillThirdParty.title, thirdPartyTitle);

    assert.equal(installHud({ sourceRoot: repoRoot, force: true, paths }).ok, true);
    assert.equal(uninstallHud({ paths }).ok, true);
    const restored = JSON.parse(fs.readFileSync(paths.settingsPath, 'utf8')) as { statusLine: unknown; title: unknown; keepMe: boolean };
    assert.deepEqual(restored.statusLine, thirdParty);
    assert.deepEqual(restored.title, thirdPartyTitle);
    assert.equal(restored.keepMe, true);
  } finally {
    ws.cleanup();
  }
}

function testCorruptSettingsRefusal(): void {
  const ws = createTempWorkspace();
  try {
    const paths = makePaths(ws);
    fs.writeFileSync(paths.settingsPath, '{broken json');
    assert.equal(installHud({ sourceRoot: repoRoot, syncQuota: false, paths }).ok, false);
    assert.equal(fs.readFileSync(paths.settingsPath, 'utf8'), '{broken json');
  } finally {
    ws.cleanup();
  }
}

describe('installer idempotency, third-party protection, and settings restoration', () => {
  it('backs up existing settings, preserves unrelated keys, toggles, and restores cleanly', testBackupToggleAndRestore);
  it('refuses to overwrite a third-party statusLine without --force and restores it on uninstall', testThirdPartyHudProtection);
  it('refuses to mutate corrupt unparseable settings.json', testCorruptSettingsRefusal);
});
