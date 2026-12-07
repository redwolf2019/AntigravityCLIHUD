import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEffectiveConfig } from '../config/loader.js';
import { HudGlyphMode, HudLanguage, HudMode, HudTheme } from '../config/schema.js';
import { runConfigSubcommand, runConfigWizard } from '../config/wizard.js';
import { runDoctor } from '../installer/doctor.js';
import { installHud, toggleHud, uninstallHud } from '../installer/install.js';
import { resolveInstallPaths } from '../installer/settings.js';
import { syncPricingFromLiteLLM } from '../metrics/pricing-cache.js';
import { syncQuotaFromCli } from '../quota/cache.js';
import { normalizeQuotaPayload } from '../quota/normalizer.js';
import { formatCountdown } from '../renderer/i18n.js';
import { processHookPayload } from '../session/hooks.js';
import {
  readStdinBounded,
  redactSensitiveText,
  renderStatusLinePayload,
  renderTitlePayload,
  RenderPipelineOptions,
} from './io.js';
import { collectOfflineUsageStats, formatOfflineUsageStats } from './stats.js';

function resolvePackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..');
}

function parseFlagValue(args: string[], prefix: string): string | undefined {
  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx];
    if (!arg) {
      continue;
    }
    if (arg.startsWith(`${prefix}=`)) {
      return arg.slice(prefix.length + 1);
    }
    if (arg === prefix && args[idx + 1]) {
      return args[idx + 1];
    }
  }
  return undefined;
}

function extractRenderOptions(args: string[]): RenderPipelineOptions {
  const mode = parseFlagValue(args, '--mode') as HudMode | undefined;
  const language = parseFlagValue(args, '--lang') as HudLanguage | undefined;
  const theme = parseFlagValue(args, '--theme') as HudTheme | undefined;
  const glyphs = parseFlagValue(args, '--glyphs') as HudGlyphMode | undefined;
  const widthStr = parseFlagValue(args, '--width');
  const widthNum = widthStr ? Number(widthStr) : Number.NaN;
  return {
    mode: mode === 'compact' || mode === 'full' || mode === 'minimal' ? mode : undefined,
    language: language === 'en' || language === 'zh' ? language : undefined,
    theme: theme === 'auto' || theme === 'dark' || theme === 'light' || theme === 'mono' ? theme : undefined,
    glyphs: glyphs === 'auto' || glyphs === 'unicode' || glyphs === 'nerd' || glyphs === 'ascii' ? glyphs : undefined,
    width: Number.isFinite(widthNum) && widthNum >= 20 ? widthNum : undefined,
  };
}

function printHelp(): void {
  const text = [
    'agy-observability-hud - Antigravity CLI Observability HUD',
    '',
    'Usage:',
    '  agy-observability-hud [render] [--mode=compact|full|minimal] [--lang=en|zh] [--width=N]',
    '  agy-observability-hud title [--lang=en|zh]',
    '  agy-observability-hud hook',
    '  agy-observability-hud install [--force] [--no-title] [--sync-quota] [--no-sync-pricing]',
    '  agy-observability-hud uninstall [--purge]',
    '  agy-observability-hud enable | disable',
    '  agy-observability-hud sync-quota',
    '  agy-observability-hud sync-pricing [--url=URL]',
    '  agy-observability-hud stats [--days=7]',
    '  agy-observability-hud doctor',
    '  agy-observability-hud config [show | set key=value | reset | wizard]',
    '  agy-observability-hud configure',
  ].join('\n');
  process.stdout.write(`${text}\n`);
}

function runSyncQuotaCommand(): number {
  const loaded = loadEffectiveConfig();
  const res = syncQuotaFromCli({ cacheDir: path.join(loaded.homeDir, 'cache'), nowMs: Date.now() });
  if (!res.ok) {
    process.stderr.write(`Quota sync failed: ${redactSensitiveText(res.error ?? 'unknown')}\n`);
    return 1;
  }
  const summary = normalizeQuotaPayload({
    raw: res.raw,
    source: 'cache',
    updatedAtMs: Date.now(),
    provider: 'Google',
    nowMs: Date.now(),
    thresholds: loaded.config.thresholds,
  });
  process.stdout.write(`Synced ${summary.buckets.length} quota bucket(s) -> ${res.cachePath ?? ''}\n`);
  for (const b of summary.buckets) {
    const pct = b.remainingPct !== null ? `${b.remainingPct.toFixed(1)}%` : 'N/A';
    process.stdout.write(`  - ${b.id} (${b.groupName ?? b.providerFamily}): ${pct}, reset in ${formatCountdown(b.resetInSeconds)}\n`);
  }
  return 0;
}

async function runSyncPricingCommand(args: string[]): Promise<number> {
  const loaded = loadEffectiveConfig();
  const customUrl = parseFlagValue(args, '--url');
  const res = await syncPricingFromLiteLLM({
    cacheDir: path.join(loaded.homeDir, 'cache'),
    nowMs: Date.now(),
    url: customUrl,
  });
  if (!res.ok) {
    process.stderr.write(`Pricing sync failed: ${redactSensitiveText(res.error ?? 'unknown')}\n`);
    return 1;
  }
  process.stdout.write(`Synced ${res.modelCount ?? 0} model rate(s) -> ${res.cachePath ?? ''}\n`);
  return 0;
}

async function runInstallCommand(rest: string[]): Promise<number> {
  const paths = resolveInstallPaths();
  const res = installHud({
    sourceRoot: resolvePackageRoot(),
    force: rest.includes('--force'),
    syncQuota: rest.includes('--sync-quota') && !rest.includes('--no-sync-quota'),
    installTitle: !rest.includes('--no-title'),
    paths,
  });
  for (const msg of res.messages) {
    process.stdout.write(`${msg}\n`);
  }
  if (!res.ok) {
    return 1;
  }
  if (!rest.includes('--no-sync-pricing')) {
    const pricingRes = await syncPricingFromLiteLLM({
      cacheDir: path.join(paths.homeDir, 'cache'),
      nowMs: Date.now(),
    });
    const note = pricingRes.ok
      ? `Synced ${pricingRes.modelCount ?? 0} LiteLLM model rate(s)`
      : `Pricing pre-sync skipped: ${pricingRes.error ?? 'unavailable'}`;
    process.stdout.write(`${note}\n`);
  }
  return 0;
}

function runInstallOrDoctorCommand(cmd: string, rest: string[]): number {
  const paths = resolveInstallPaths();
  if (cmd === 'uninstall') {
    const res = uninstallHud({ paths, purgeData: rest.includes('--purge') });
    for (const msg of res.messages) {
      process.stdout.write(`${msg}\n`);
    }
    return res.ok ? 0 : 1;
  }
  if (cmd === 'enable' || cmd === 'disable') {
    const res = toggleHud(cmd === 'enable', paths);
    process.stdout.write(`${res.messages.join('\n')}\n`);
    return res.ok ? 0 : 1;
  }
  const report = runDoctor({ paths, projectDir: process.cwd() });
  for (const c of report.checks) {
    process.stdout.write(`[${c.status.toUpperCase()}] ${c.name}: ${c.detail}\n`);
  }
  return report.ok ? 0 : 1;
}

async function runRenderCommand(rest: string[]): Promise<number> {
  const raw = await readStdinBounded(250);
  try {
    const output = renderStatusLinePayload(raw, extractRenderOptions(rest));
    process.stdout.write(`${output}\n`);
  } catch (err: unknown) {
    if (process.env.AGY_HUD_DEBUG === '1') {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`HUD render fallback: ${redactSensitiveText(msg)}\n`);
    }
    process.stdout.write('agy-observability-hud | --\n');
  }
  return 0;
}

async function runTitleCommand(rest: string[]): Promise<number> {
  const raw = await readStdinBounded(250);
  try {
    const title = renderTitlePayload(raw, extractRenderOptions(rest));
    process.stdout.write(`${title}\n`);
  } catch {
    process.stdout.write('agy-observability-hud\n');
  }
  return 0;
}

function runStatsCommand(rest: string[]): number {
  const daysRaw = parseFlagValue(rest, '--days');
  const daysNum = daysRaw ? Number(daysRaw) : 7;
  const summary = collectOfflineUsageStats({ days: Number.isFinite(daysNum) ? daysNum : 7 });
  process.stdout.write(`${formatOfflineUsageStats(summary)}\n`);
  return 0;
}

async function dispatchSecondaryCommand(cmd: string, rest: string[]): Promise<number | null> {
  if (cmd === 'install') {
    return runInstallCommand(rest);
  }
  if (cmd === 'uninstall' || cmd === 'enable' || cmd === 'disable' || cmd === 'doctor') {
    return runInstallOrDoctorCommand(cmd, rest);
  }
  if (cmd === 'sync-quota') {
    return runSyncQuotaCommand();
  }
  if (cmd === 'sync-pricing') {
    return runSyncPricingCommand(rest);
  }
  if (cmd === 'stats') {
    return runStatsCommand(rest);
  }
  if (cmd === 'config') {
    return runConfigSubcommand(rest, { projectDir: process.cwd() });
  }
  if (cmd === 'configure') {
    await runConfigWizard();
    return 0;
  }
  return null;
}

export async function runCli(argv: string[]): Promise<number> {
  const first = argv[0];
  const cmd = !first || first.startsWith('--') ? 'render' : first;
  const rest = !first || first.startsWith('--') ? argv : argv.slice(1);

  if (cmd === 'help' || first === '--help' || first === '-h') {
    printHelp();
    return 0;
  }
  if (cmd === 'hook') {
    const raw = await readStdinBounded(250);
    try {
      const out = processHookPayload(raw);
      process.stdout.write(`${JSON.stringify(out.response)}\n`);
    } catch {
      process.stdout.write('{}\n');
    }
    return 0;
  }
  if (cmd === 'render') {
    return runRenderCommand(rest);
  }
  if (cmd === 'title') {
    return runTitleCommand(rest);
  }
  const secondary = await dispatchSecondaryCommand(cmd, rest);
  if (secondary !== null) {
    return secondary;
  }
  process.stderr.write(`Unknown command: ${cmd}\n`);
  printHelp();
  return 1;
}
