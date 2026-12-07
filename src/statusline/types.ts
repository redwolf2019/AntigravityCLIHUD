export type ProviderName =
  | 'Google'
  | 'Anthropic'
  | 'OpenAI'
  | 'DeepSeek'
  | 'Meta'
  | 'Mistral'
  | 'Qwen'
  | 'Custom'
  | 'Unknown';

export type ReasoningEffort = 'Low' | 'Medium' | 'High' | 'XHigh' | 'Max';

export type NormalizedAgentState =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'tool_use'
  | 'reviewing'
  | 'error'
  | 'initializing'
  | 'authenticating'
  | 'unknown';

export interface SubagentEntry {
  name: string;
  role: string;
  status: string;
  model: string | null;
}

export interface ContextCurrentUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  hasAnyField: boolean;
}

export interface ContextWindowInput {
  totalInputTokens: number | null;
  totalOutputTokens: number | null;
  contextWindowSize: number | null;
  usedPercentage: number | null;
  remainingPercentage: number | null;
  currentUsage: ContextCurrentUsage | null;
}

export interface CostInput {
  totalUsd: number | null;
  subagentUsd: number | null;
  turnUsd: number | null;
  estimated: boolean | null;
}

export interface TimingExtensionInput {
  ttftMs: number | null;
  firstTokenAtMs: number | null;
  requestStartedAtMs: number | null;
  requestDurationMs: number | null;
  generationDurationMs: number | null;
  toolDurationMs: number | null;
  currentTool: string | null;
  mcpCount: number | null;
  toolCallsCount: number | null;
  toolErrorsCount: number | null;
}

export interface NormalizedStatusLineInput {
  valid: boolean;
  parseError: string | null;
  cliVersion: string | null;
  sessionId: string | null;
  conversationTitle: string | null;
  transcriptPath: string | null;
  cwd: string | null;
  projectDir: string | null;
  modelId: string | null;
  modelDisplayName: string;
  provider: ProviderName;
  effort: ReasoningEffort | null;
  planTier: string | null;
  email: string | null;
  agentState: NormalizedAgentState;
  agentStateRaw: string | null;
  cycleMode: string | null;
  sandboxEnabled: boolean | null;
  vcsType: string | null;
  vcsBranch: string | null;
  vcsDirty: boolean | null;
  contextWindow: ContextWindowInput;
  exceeds200kTokens: boolean | null;
  agentName: string | null;
  quotaRaw: unknown;
  cost: CostInput;
  subagents: SubagentEntry[];
  pendingInputCount: number | null;
  toolConfirmationPending: boolean;
  taskCount: number | null;
  artifactCount: number | null;
  terminalWidth: number | null;
  vimMode: string | null;
  extensions: TimingExtensionInput;
}

export interface GitWorkspaceInfo {
  isRepo: boolean;
  repoRoot: string | null;
  projectName: string;
  branch: string | null;
  dirty: boolean | null;
  detached: boolean;
}
