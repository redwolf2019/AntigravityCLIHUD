import { isPlainObject } from '../config/schema.js';
import { stripUtf8Bom } from '../config/loader.js';
import {
  ContextCurrentUsage,
  ContextWindowInput,
  CostInput,
  NormalizedAgentState,
  NormalizedStatusLineInput,
  ProviderName,
  ReasoningEffort,
  SubagentEntry,
  TimingExtensionInput,
} from './types.js';

function pickString(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return null;
}

function pickNonNegNumber(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      return val;
    }
  }
  return null;
}

function clampPct(value: number | null): number | null {
  return value === null ? null : Math.min(100, Math.max(0, value));
}

function pickBool(obj: Record<string, unknown>, ...keys: string[]): boolean | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') {
      return val;
    }
  }
  return null;
}

function pickTimestampMs(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val < 1e12 ? val * 1000 : val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const ms = Date.parse(val.trim());
      if (Number.isFinite(ms)) {
        return ms;
      }
    }
  }
  return null;
}

export function normalizeEffort(raw: string | null | undefined): ReasoningEffort | null {
  if (!raw) {
    return null;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === 'low') {
    return 'Low';
  }
  if (lower === 'medium' || lower === 'med') {
    return 'Medium';
  }
  if (lower === 'high') {
    return 'High';
  }
  if (lower === 'xhigh' || lower === 'x-high' || lower === 'extra-high') {
    return 'XHigh';
  }
  if (lower === 'max') {
    return 'Max';
  }
  return null;
}

export function inferProvider(modelText: string | null, explicitProvider: string | null): ProviderName {
  const combined = `${explicitProvider ?? ''} ${modelText ?? ''}`.toLowerCase();
  if (combined.includes('google') || combined.includes('gemini') || combined.includes('gemma') || combined.includes('orchestrator')) {
    return 'Google';
  }
  if (combined.includes('anthropic') || combined.includes('claude')) {
    return 'Anthropic';
  }
  if (combined.includes('openai') || /\b(gpt|o1|o3|o4|chatgpt)\b/.test(combined)) {
    return 'OpenAI';
  }
  if (combined.includes('deepseek')) {
    return 'DeepSeek';
  }
  if (combined.includes('meta') || combined.includes('llama')) {
    return 'Meta';
  }
  if (combined.includes('mistral') || combined.includes('mixtral') || combined.includes('codestral')) {
    return 'Mistral';
  }
  if (combined.includes('qwen')) {
    return 'Qwen';
  }
  return modelText && modelText.trim().length > 0 ? 'Custom' : 'Unknown';
}

function parseModelFields(root: Record<string, unknown>): {
  modelId: string | null;
  modelDisplayName: string;
  provider: ProviderName;
  effort: ReasoningEffort | null;
} {
  const rawModel = root.model;
  let modelId: string | null = null;
  let displayRaw: string | null = null;
  let explicitEffort: string | null = pickString(root, 'effort', 'reasoning_effort', 'reasoningEffort');
  let explicitProvider: string | null = pickString(root, 'model_provider', 'modelProvider', 'provider');

  if (typeof rawModel === 'string' && rawModel.trim().length > 0) {
    modelId = rawModel.trim();
    displayRaw = modelId;
  } else if (isPlainObject(rawModel)) {
    modelId = pickString(rawModel, 'id', 'name', 'model_id', 'modelId');
    displayRaw = pickString(rawModel, 'display_name', 'displayName', 'label', 'id', 'name');
    explicitEffort = pickString(rawModel, 'effort', 'reasoning_effort', 'reasoningEffort') ?? explicitEffort;
    explicitProvider = pickString(rawModel, 'provider') ?? explicitProvider;
  }

  const rawName = displayRaw ?? modelId ?? '';
  const suffixMatch = /\s*\((low|medium|high|xhigh|max)\)\s*$/i.exec(rawName);
  const effort = normalizeEffort(explicitEffort) ?? normalizeEffort(suffixMatch?.[1] ?? null);
  const cleanName = suffixMatch ? rawName.slice(0, suffixMatch.index).trim() : rawName.trim();

  return {
    modelId,
    modelDisplayName: cleanName.length > 0 ? cleanName : 'Unknown Model',
    provider: inferProvider(`${modelId ?? ''} ${cleanName}`, explicitProvider),
    effort,
  };
}

export function normalizeAgentState(raw: string | null): NormalizedAgentState {
  if (!raw) {
    return 'unknown';
  }
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'idle' || key === 'ready' || key === 'waiting') {
    return 'idle';
  }
  if (key === 'thinking' || key === 'reasoning') {
    return 'thinking';
  }
  if (key === 'working' || key === 'running' || key === 'streaming' || key === 'generating') {
    return 'working';
  }
  if (key === 'tool_use' || key === 'tool' || key === 'executing_tool') {
    return 'tool_use';
  }
  if (key === 'reviewing' || key === 'awaiting_approval' || key === 'asking') {
    return 'reviewing';
  }
  if (key === 'error' || key === 'failed') {
    return 'error';
  }
  if (key === 'initializing' || key === 'init' || key === 'starting') {
    return 'initializing';
  }
  if (key === 'authenticating' || key === 'auth') {
    return 'authenticating';
  }
  return 'unknown';
}

function parseCurrentUsage(raw: unknown): ContextCurrentUsage | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const inputTokens = pickNonNegNumber(raw, 'input_tokens', 'inputTokens');
  const outputTokens = pickNonNegNumber(raw, 'output_tokens', 'outputTokens');
  const cacheReadTokens = pickNonNegNumber(raw, 'cache_read_input_tokens', 'cacheReadInputTokens', 'cache_read_tokens', 'cacheReadTokens');
  const cacheWriteTokens = pickNonNegNumber(
    raw,
    'cache_creation_input_tokens',
    'cacheCreationInputTokens',
    'cache_write_input_tokens',
    'cacheWriteInputTokens',
    'cache_write_tokens',
  );
  const hasAnyField = inputTokens !== null || outputTokens !== null || cacheReadTokens !== null || cacheWriteTokens !== null;
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, hasAnyField };
}

function parseContextWindow(root: Record<string, unknown>): ContextWindowInput {
  const cw = isPlainObject(root.context_window)
    ? root.context_window
    : isPlainObject(root.contextWindow)
      ? root.contextWindow
      : {};
  const modelObj = isPlainObject(root.model) ? root.model : {};
  const rawWindowSize =
    pickNonNegNumber(cw, 'context_window_size', 'contextWindowSize', 'max_tokens', 'maxTokens') ??
    pickNonNegNumber(modelObj, 'context_window', 'contextWindow', 'max_context_tokens');
  const contextWindowSize = rawWindowSize !== null && rawWindowSize > 0 ? rawWindowSize : null;
  const rawCurrent = cw.current_usage ?? cw.currentUsage;
  return {
    totalInputTokens: pickNonNegNumber(cw, 'total_input_tokens', 'totalInputTokens'),
    totalOutputTokens: pickNonNegNumber(cw, 'total_output_tokens', 'totalOutputTokens'),
    contextWindowSize,
    usedPercentage: clampPct(pickNonNegNumber(cw, 'used_percentage', 'usedPercentage')),
    remainingPercentage: clampPct(pickNonNegNumber(cw, 'remaining_percentage', 'remainingPercentage')),
    currentUsage: parseCurrentUsage(rawCurrent),
  };
}

function parseCost(root: Record<string, unknown>): CostInput {
  const rawCost = isPlainObject(root.cost) ? root.cost : null;
  if (!rawCost) {
    return { totalUsd: null, subagentUsd: null, turnUsd: null, estimated: null };
  }
  return {
    totalUsd: pickNonNegNumber(rawCost, 'total_usd', 'total_cost_usd', 'totalUsd', 'totalCostUsd'),
    subagentUsd: pickNonNegNumber(rawCost, 'subagent_usd', 'subagentUsd'),
    turnUsd: pickNonNegNumber(rawCost, 'turn_usd', 'turnUsd', 'last_turn_usd'),
    estimated: pickBool(rawCost, 'estimated'),
  };
}

function parseSubagents(raw: unknown): SubagentEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: SubagentEntry[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      continue;
    }
    const name = pickString(item, 'name', 'id') ?? 'subagent';
    const role = pickString(item, 'role') ?? '';
    const status = pickString(item, 'status', 'state') ?? 'unknown';
    const model = pickString(item, 'model');
    entries.push({ name, role, status, model });
  }
  return entries;
}

function parseExtensions(root: Record<string, unknown>): TimingExtensionInput {
  const perf = isPlainObject(root.performance) ? root.performance : isPlainObject(root.metrics) ? root.metrics : {};
  const toolsObj = isPlainObject(root.tools) ? root.tools : {};
  return {
    ttftMs: pickNonNegNumber(root, 'ttft_ms', 'ttftMs') ?? pickNonNegNumber(perf, 'ttft_ms', 'ttftMs'),
    firstTokenAtMs: pickTimestampMs(root, 'first_token_at', 'firstTokenAt') ?? pickTimestampMs(perf, 'first_token_at', 'firstTokenAt'),
    requestStartedAtMs: pickTimestampMs(root, 'request_started_at', 'requestStartedAt') ?? pickTimestampMs(perf, 'request_started_at', 'requestStartedAt'),
    requestDurationMs: pickNonNegNumber(root, 'request_duration_ms', 'requestDurationMs') ?? pickNonNegNumber(perf, 'request_duration_ms', 'requestDurationMs'),
    generationDurationMs: pickNonNegNumber(root, 'generation_duration_ms', 'generationDurationMs') ?? pickNonNegNumber(perf, 'generation_duration_ms', 'generationDurationMs'),
    toolDurationMs: pickNonNegNumber(root, 'tool_duration_ms', 'toolDurationMs') ?? pickNonNegNumber(perf, 'tool_duration_ms', 'toolDurationMs'),
    currentTool: pickString(root, 'current_tool', 'currentTool') ?? pickString(toolsObj, 'current', 'active'),
    mcpCount: pickNonNegNumber(root, 'mcp_count', 'mcpCount'),
    toolCallsCount: pickNonNegNumber(root, 'tool_calls_count', 'toolCallsCount') ?? pickNonNegNumber(toolsObj, 'total', 'calls'),
    toolErrorsCount: pickNonNegNumber(root, 'tool_errors_count', 'toolErrorsCount') ?? pickNonNegNumber(toolsObj, 'errors', 'failures'),
  };
}

const EMPTY_CONTEXT_WINDOW: ContextWindowInput = {
  totalInputTokens: null,
  totalOutputTokens: null,
  contextWindowSize: null,
  usedPercentage: null,
  remainingPercentage: null,
  currentUsage: null,
};

const EMPTY_COST: CostInput = { totalUsd: null, subagentUsd: null, turnUsd: null, estimated: null };

const EMPTY_EXTENSIONS: TimingExtensionInput = {
  ttftMs: null,
  firstTokenAtMs: null,
  requestStartedAtMs: null,
  requestDurationMs: null,
  generationDurationMs: null,
  toolDurationMs: null,
  currentTool: null,
  mcpCount: null,
  toolCallsCount: null,
  toolErrorsCount: null,
};

function emptyParsedInput(parseError: string | null): NormalizedStatusLineInput {
  return {
    valid: parseError === null,
    parseError,
    cliVersion: null,
    sessionId: null,
    conversationTitle: null,
    transcriptPath: null,
    cwd: null,
    projectDir: null,
    modelId: null,
    modelDisplayName: 'Unknown Model',
    provider: 'Unknown',
    effort: null,
    planTier: null,
    email: null,
    agentState: 'unknown',
    agentStateRaw: null,
    cycleMode: null,
    sandboxEnabled: null,
    vcsType: null,
    vcsBranch: null,
    vcsDirty: null,
    contextWindow: { ...EMPTY_CONTEXT_WINDOW },
    exceeds200kTokens: null,
    agentName: null,
    quotaRaw: null,
    cost: { ...EMPTY_COST },
    subagents: [],
    pendingInputCount: null,
    toolConfirmationPending: false,
    taskCount: null,
    artifactCount: null,
    terminalWidth: null,
    vimMode: null,
    extensions: { ...EMPTY_EXTENSIONS },
  };
}

function mapParsedObject(parsed: Record<string, unknown>): NormalizedStatusLineInput {
  const ws = isPlainObject(parsed.workspace) ? parsed.workspace : {};
  const vcs = isPlainObject(parsed.vcs) ? parsed.vcs : {};
  const sandbox = isPlainObject(parsed.sandbox) ? parsed.sandbox : {};
  const agentObj = isPlainObject(parsed.agent) ? parsed.agent : {};
  const vimObj = isPlainObject(parsed.vim) ? parsed.vim : {};
  const model = parseModelFields(parsed);
  const agentStateRaw = pickString(parsed, 'agent_state', 'agentState');
  const cwd = pickString(parsed, 'cwd') ?? pickString(ws, 'current_dir', 'currentDir');
  const projectDir = pickString(ws, 'project_dir', 'projectDir') ?? cwd;

  return {
    valid: true,
    parseError: null,
    cliVersion: pickString(parsed, 'version'),
    sessionId: pickString(parsed, 'session_id', 'sessionId', 'conversation_id', 'conversationId'),
    conversationTitle: pickString(parsed, 'conversation_title', 'conversationTitle'),
    transcriptPath: pickString(parsed, 'transcript_path', 'transcriptPath'),
    cwd,
    projectDir,
    modelId: model.modelId,
    modelDisplayName: model.modelDisplayName,
    provider: model.provider,
    effort: model.effort,
    planTier: pickString(parsed, 'plan_tier', 'planTier'),
    email: pickString(parsed, 'email'),
    agentState: normalizeAgentState(agentStateRaw),
    agentStateRaw,
    cycleMode: pickString(parsed, 'cycle_mode', 'cycleMode'),
    sandboxEnabled: pickBool(sandbox, 'enabled'),
    vcsType: pickString(vcs, 'type'),
    vcsBranch: pickString(vcs, 'branch'),
    vcsDirty: pickBool(vcs, 'dirty'),
    contextWindow: parseContextWindow(parsed),
    exceeds200kTokens: pickBool(parsed, 'exceeds_200k_tokens', 'exceeds200kTokens'),
    agentName: pickString(agentObj, 'name') ?? pickString(parsed, 'agent_name', 'agentName'),
    quotaRaw: parsed.quota ?? null,
    cost: parseCost(parsed),
    subagents: parseSubagents(parsed.subagents),
    pendingInputCount: pickNonNegNumber(parsed, 'pending_input_count', 'pendingInputCount'),
    toolConfirmationPending: pickBool(parsed, 'tool_confirmation_pending', 'toolConfirmationPending') ?? false,
    taskCount: pickNonNegNumber(parsed, 'task_count', 'taskCount'),
    artifactCount: pickNonNegNumber(parsed, 'artifact_count', 'artifactCount'),
    terminalWidth: pickNonNegNumber(parsed, 'terminal_width', 'terminalWidth'),
    vimMode: pickString(vimObj, 'mode') ?? pickString(parsed, 'vim_mode', 'vimMode'),
    extensions: parseExtensions(parsed),
  };
}

export function parseStatusLineJson(rawInput: string): NormalizedStatusLineInput {
  const cleaned = stripUtf8Bom(rawInput).trim();
  if (cleaned.length === 0) {
    return emptyParsedInput('Empty stdin payload');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return emptyParsedInput(`Invalid JSON: ${message}`);
  }
  if (!isPlainObject(parsed)) {
    return emptyParsedInput('Root stdin payload must be a JSON object');
  }
  return mapParsedObject(parsed);
}
