import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import {
  applyConfigOverrides,
  loadEffectiveConfig,
  saveGlobalConfig,
} from './loader.js';
import {
  DEFAULT_HUD_CONFIG,
  HudConfig,
  HudGlyphMode,
  HudLanguage,
  HudMode,
  HudTheme,
  normalizeHudConfig,
} from './schema.js';

function pickChoice<T extends string>(raw: string, allowed: readonly T[], fallback: T): T {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return fallback;
  }
  return (allowed as readonly string[]).includes(trimmed) ? (trimmed as T) : fallback;
}

function parseYesNo(raw: string, fallback: boolean): boolean {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'y' || trimmed === 'yes' || trimmed === 'true' || trimmed === '1') {
    return true;
  }
  if (trimmed === 'n' || trimmed === 'no' || trimmed === 'false' || trimmed === '0') {
    return false;
  }
  return fallback;
}

export async function runConfigWizard(homeDir?: string): Promise<HudConfig> {
  const loaded = loadEffectiveConfig({ homeDir });
  const current = loaded.config;
  const rl = readline.createInterface({ input, output });

  try {
    const modeAns = await rl.question(`HUD mode [compact/full/minimal] (${current.mode}): `);
    const langAns = await rl.question(`Language [en/zh] (${current.language}): `);
    const themeAns = await rl.question(`Color theme [auto/dark/light/mono] (${current.theme}): `);
    const glyphAns = await rl.question(`Glyph set [auto/unicode/nerd/ascii] (${current.glyphs}): `);
    const sidAns = await rl.question(`Show Session ID [y/n] (${current.sections.sessionId ? 'y' : 'n'}): `);
    const emailAns = await rl.question(`Show account email [y/n] (${current.privacy.showEmail ? 'y' : 'n'}): `);
    const speedAns = await rl.question(`Rolling speed window (requests) [${current.speedWindowSize}]: `);

    const parsedWindow = Number(speedAns.trim());
    const nextConfig = normalizeHudConfig({
      ...current,
      mode: pickChoice<HudMode>(modeAns, ['compact', 'full', 'minimal'], current.mode),
      language: pickChoice<HudLanguage>(langAns, ['en', 'zh'], current.language),
      theme: pickChoice<HudTheme>(themeAns, ['auto', 'dark', 'light', 'mono'], current.theme),
      glyphs: pickChoice<HudGlyphMode>(glyphAns, ['auto', 'unicode', 'nerd', 'ascii'], current.glyphs),
      sections: {
        ...current.sections,
        sessionId: parseYesNo(sidAns, current.sections.sessionId),
      },
      privacy: {
        ...current.privacy,
        showEmail: parseYesNo(emailAns, current.privacy.showEmail),
      },
      speedWindowSize: Number.isFinite(parsedWindow) && parsedWindow > 0 ? parsedWindow : current.speedWindowSize,
    });

    const savedPath = saveGlobalConfig(nextConfig, loaded.homeDir);
    output.write(`Saved configuration to ${savedPath}\n`);
    return nextConfig;
  } finally {
    rl.close();
  }
}

export async function runConfigSubcommand(
  args: string[],
  options?: { homeDir?: string; projectDir?: string },
): Promise<number> {
  const action = args[0] ?? 'show';
  const loaded = loadEffectiveConfig(options);

  if (action === 'show') {
    output.write(`${JSON.stringify({ path: loaded.globalConfigPath, projectOverride: loaded.projectConfigPath, config: loaded.config }, null, 2)}\n`);
    return 0;
  }
  if (action === 'reset') {
    const saved = saveGlobalConfig(DEFAULT_HUD_CONFIG, loaded.homeDir);
    output.write(`Reset configuration to defaults at ${saved}\n`);
    return 0;
  }
  if (action === 'set') {
    const assignments = args.slice(1);
    if (assignments.length === 0) {
      process.stderr.write('Missing key=value argument(s). Usage: agy-observability-hud config set key=value\n');
      return 1;
    }
    const globalOnly = loadEffectiveConfig({ homeDir: options?.homeDir });
    const result = applyConfigOverrides(globalOnly.config, assignments);
    if (result.errors.length > 0) {
      process.stderr.write(`${result.errors.join('\n')}\n`);
      return 1;
    }
    const saved = saveGlobalConfig(result.config, globalOnly.homeDir);
    output.write(`Updated ${result.changedKeys.join(', ')} in ${saved}\n`);
    return 0;
  }
  if (action === 'wizard') {
    await runConfigWizard(loaded.homeDir);
    return 0;
  }

  process.stderr.write(`Unknown config subcommand: ${action}. Use show | set key=value | reset | wizard.\n`);
  return 1;
}
