import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export interface TempWorkspace {
  rootDir: string;
  hudHomeDir: string;
  antigravityDir: string;
  geminiConfigDir: string;
  localBinDir: string;
  projectDir: string;
  cleanup: () => void;
}

export function createTempWorkspace(prefix = 'agy-hud-test-'): TempWorkspace {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const hudHomeDir = path.join(rootDir, 'hud-home');
  const antigravityDir = path.join(rootDir, 'antigravity-cli');
  const geminiConfigDir = path.join(rootDir, 'gemini-config');
  const localBinDir = path.join(rootDir, 'local-bin');
  const projectDir = path.join(rootDir, 'project');

  fs.mkdirSync(hudHomeDir, { recursive: true });
  fs.mkdirSync(antigravityDir, { recursive: true });
  fs.mkdirSync(geminiConfigDir, { recursive: true });
  fs.mkdirSync(localBinDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });

  return {
    rootDir,
    hudHomeDir,
    antigravityDir,
    geminiConfigDir,
    localBinDir,
    projectDir,
    cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }),
  };
}

export function stripAnsi(text: string): string {
  return stripVTControlCharacters(text);
}
