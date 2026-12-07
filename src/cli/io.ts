import * as fs from 'node:fs';
import * as path from 'node:path';
import { loadEffectiveConfig } from '../config/loader.js';
import { HudConfig, HudGlyphMode, HudLanguage, HudMode, HudTheme } from '../config/schema.js';
import { buildHudViewModel } from '../metrics/engine.js';
import { resolveGlyphMode } from '../renderer/glyphs.js';
import { renderHud } from '../renderer/render.js';
import { renderTerminalTitle } from '../renderer/title.js';
import { pruneExpiredSessions, updateSessionStateAtomic } from '../session/store.js';
import { parseStatusLineJson } from '../statusline/parser.js';
import { resolveGitWorkspace, resolveMcpCount } from '../statusline/workspace.js';
import { readTranscriptIncremental } from '../transcript/reader.js';

export interface RenderPipelineOptions {
  homeDir?: string | undefined;
  nowMs?: number | undefined;
  width?: number | undefined;
  mode?: HudMode | undefined;
  language?: HudLanguage | undefined;
  theme?: HudTheme | undefined;
  glyphs?: HudGlyphMode | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

export async function readStdinBounded(timeoutMs = 250): Promise<string> {
  if (process.stdin.isTTY) {
    return '';
  }
  return new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdin.removeListener('error', onError);
      try {
        process.stdin.pause();
      } catch {
      }
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      const remaining = 1_048_576 - totalBytes;
      if (remaining > 0) {
        const slice = buf.subarray(0, remaining);
        chunks.push(slice);
        totalBytes += slice.length;
      }
      if (totalBytes >= 1_048_576) {
        finish();
      }
    };
    const onEnd = () => finish();
    const onError = () => finish();
    const timer = setTimeout(finish, timeoutMs);

    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
    process.stdin.resume();
  });
}

export function redactSensitiveText(text: string): string {
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|ya29\.[A-Za-z0-9._-]{10,}|gh[pousr]_[A-Za-z0-9_]{12,})\b/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1[REDACTED]')
    .replace(/((?:api[_-]?key|token|cookie|secret|password|authorization)["'\s:=]+)([^\s"',;}]+)/gi, '$1[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
}

function appendDebugLog(homeDir: string, message: string): void {
  try {
    fs.mkdirSync(homeDir, { recursive: true });
    const logPath = path.join(homeDir, 'debug.log');
    const stat = fs.existsSync(logPath) ? fs.statSync(logPath) : null;
    if (stat && stat.size > 524288) {
      fs.renameSync(logPath, `${logPath}.1`);
    }
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${redactSensitiveText(message)}\n`);
  } catch {
  }
}

function applyRenderFlagOverrides(config: HudConfig, options?: RenderPipelineOptions): HudConfig {
  if (!options) {
    return config;
  }
  return {
    ...config,
    mode: options.mode ?? config.mode,
    language: options.language ?? config.language,
    theme: options.theme ?? config.theme,
    glyphs: options.glyphs ?? config.glyphs,
  };
}

function resolveWorkspaceContext(
  parsed: ReturnType<typeof parseStatusLineJson>,
  effectiveConfig: HudConfig,
  cacheDir: string,
  nowMs: number,
) {
  const git = resolveGitWorkspace({
    cwd: parsed.cwd,
    projectDir: parsed.projectDir,
    stdinBranch: parsed.vcsBranch,
    stdinDirty: parsed.vcsDirty,
    cacheDir,
    ttlSeconds: effectiveConfig.cache.gitTtlSeconds,
    nowMs,
  });
  const mcpCount = resolveMcpCount({
    cwd: parsed.cwd,
    projectDir: parsed.projectDir,
    explicitCount: parsed.extensions.mcpCount,
    cacheDir,
    ttlSeconds: effectiveConfig.cache.mcpTtlSeconds,
    nowMs,
  });
  return { git, mcpCount };
}

export function renderStatusLinePayload(rawStdin: string, options?: RenderPipelineOptions): string {
  const nowMs = options?.nowMs ?? Date.now();
  const parsed = parseStatusLineJson(rawStdin);
  const loaded = loadEffectiveConfig({
    homeDir: options?.homeDir,
    projectDir: parsed.projectDir ?? parsed.cwd ?? undefined,
    env: options?.env,
  });
  const effectiveConfig = applyRenderFlagOverrides(loaded.config, options);
  const cacheDir = path.join(loaded.homeDir, 'cache');

  if (effectiveConfig.debug && !parsed.valid) {
    appendDebugLog(loaded.homeDir, `statusLine parse issue: ${parsed.parseError ?? 'unknown'}`);
  }
  if (effectiveConfig.debug && loaded.warnings.length > 0) {
    appendDebugLog(loaded.homeDir, `config warnings: ${loaded.warnings.join('; ')}`);
  }

  const { git, mcpCount } = resolveWorkspaceContext(parsed, effectiveConfig, cacheDir, nowMs);
  const rendered = updateSessionStateAtomic(loaded.homeDir, parsed.sessionId, nowMs, (state) => {
    const delta = readTranscriptIncremental({
      transcriptPath: parsed.transcriptPath,
      previousOffset: state.transcriptByteOffset,
      maxReadBytes: effectiveConfig.cache.maxTranscriptReadBytes,
    });
    const view = buildHudViewModel({
      parsed,
      delta,
      state,
      git,
      mcpServerCount: mcpCount,
      config: effectiveConfig,
      cacheDir,
      nowMs,
      env: options?.env,
    });
    return renderHud(view, effectiveConfig, { width: options?.width, env: options?.env });
  });

  pruneExpiredSessions(loaded.homeDir, effectiveConfig.cache.sessionRetentionDays, nowMs);
  return rendered;
}

function resolveTitleContextPct(parsed: ReturnType<typeof parseStatusLineJson>): number | null {
  const cw = parsed.contextWindow;
  const cu = cw.currentUsage;
  if (cu?.hasAnyField && cw.contextWindowSize !== null && cw.contextWindowSize > 0) {
    const used = (cu.inputTokens ?? 0) + (cu.cacheReadTokens ?? 0) + (cu.cacheWriteTokens ?? 0) + (cu.outputTokens ?? 0);
    return Math.min(100, Math.max(0, (used / cw.contextWindowSize) * 100));
  }
  if (cw.usedPercentage !== null) {
    return cw.usedPercentage;
  }
  if (cw.remainingPercentage !== null) {
    return Math.min(100, Math.max(0, 100 - cw.remainingPercentage));
  }
  return null;
}

export function renderTitlePayload(rawStdin: string, options?: RenderPipelineOptions): string {
  const parsed = parseStatusLineJson(rawStdin);
  const loaded = loadEffectiveConfig({
    homeDir: options?.homeDir,
    projectDir: parsed.projectDir ?? parsed.cwd ?? undefined,
    env: options?.env,
  });
  const language = options?.language ?? loaded.config.language;
  const projectDir = parsed.projectDir ?? parsed.cwd;
  const asciiFallback = resolveGlyphMode(loaded.config.glyphs, options?.env ?? process.env) === 'ascii';
  return renderTerminalTitle(
    {
      projectName: projectDir ? path.basename(projectDir) : '',
      modelDisplayName: parsed.modelDisplayName,
      usedPercentage: resolveTitleContextPct(parsed),
      state: parsed.agentState,
      toolConfirmationPending: parsed.toolConfirmationPending,
      pendingInputCount: Math.max(0, Math.round(parsed.pendingInputCount ?? 0)),
    },
    language,
    asciiFallback,
  );
}
