import { QuotaSummary } from '../quota/types.js';
import { SpeedPrecisionSource } from '../session/types.js';
import {
  GitWorkspaceInfo,
  NormalizedAgentState,
  ProviderName,
  ReasoningEffort,
  SubagentEntry,
} from '../statusline/types.js';

export type ContextPressureLevel = 'normal' | 'warn' | 'high' | 'critical';
export type SpeedHeadlineKind = 'gen' | 'eff' | 'none';
export type CostKind = 'native_billed' | 'api_equivalent_estimate' | 'none';

export interface TokenMetricsView {
  turnInputTokens: number | null;
  turnOutputTokens: number | null;
  turnCacheReadTokens: number | null;
  turnCacheWriteTokens: number | null;
  sessionTotalTokens: number | null;
  ttftMs: number | null;
  generationSpeedTokPerSec: number | null;
  effectiveThroughputTokPerSec: number | null;
  turnAvgSpeedTokPerSec: number | null;
  rollingAvgSpeedTokPerSec: number | null;
  rollingWindowSize: number;
  rollingSampleCount: number;
  sessionAvgActiveTokPerSec: number | null;
  headlineSpeedTokPerSec: number | null;
  headlineSpeedKind: SpeedHeadlineKind;
  speedSource: SpeedPrecisionSource;
  lastStepDurationMs: number | null;
}

export interface ContextMetricsView {
  windowSize: number | null;
  usedTokens: number | null;
  remainingTokens: number | null;
  usedPercentage: number | null;
  cacheHitRatioPct: number | null;
  pressureLevel: ContextPressureLevel;
  exceeds200k: boolean;
}

export interface TimingMetricsView {
  sessionDurationMs: number | null;
  taskDurationMs: number | null;
  lastRequestDurationMs: number | null;
  modelGenerationDurationMs: number | null;
  toolExecutionDurationMs: number | null;
  agentActiveTimeMs: number | null;
  agentIdleTimeMs: number | null;
}

export interface CostMetricsView {
  turnUsd: number | null;
  sessionUsd: number | null;
  cumulativeUsd: number | null;
  inputUsd: number | null;
  outputUsd: number | null;
  cacheUsd: number | null;
  kind: CostKind;
  pricingSource: string | null;
  pricingUpdatedAt: string | null;
}

export interface AgentToolsView {
  state: NormalizedAgentState;
  toolConfirmationPending: boolean;
  pendingInputCount: number;
  artifactCount: number;
  subagentCount: number;
  runningSubagentCount: number;
  subagents: SubagentEntry[];
  toolCalls: number;
  toolSuccesses: number;
  toolFailures: number;
  currentTool: string | null;
  mcpServerCount: number;
  backgroundTaskCount: number;
}

export interface HudViewModel {
  validInput: boolean;
  parseError: string | null;
  cliVersion: string | null;
  sessionId: string | null;
  conversationTitle: string | null;
  agentName: string | null;
  vimMode: string | null;
  provider: ProviderName;
  modelDisplayName: string;
  effort: ReasoningEffort | null;
  planTier: string | null;
  email: string | null;
  cwd: string | null;
  git: GitWorkspaceInfo;
  cycleMode: string | null;
  sandboxEnabled: boolean | null;
  terminalWidth: number | null;
  tokens: TokenMetricsView;
  context: ContextMetricsView;
  timings: TimingMetricsView;
  quota: QuotaSummary;
  cost: CostMetricsView;
  activity: AgentToolsView;
}
