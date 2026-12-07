import { HudLanguage } from '../config/schema.js';
import { NormalizedAgentState } from '../statusline/types.js';

export interface HudLabels {
  agentStates: Record<NormalizedAgentState, string>;
  context: string;
  task: string;
  session: string;
  lastReq: string;
  modelGen: string;
  toolTime: string;
  active: string;
  idle: string;
  inTok: string;
  outTok: string;
  cacheRead: string;
  cacheHit: string;
  cacheWrite: string;
  totalTok: string;
  ttft: string;
  genSpeed: string;
  effSpeed: string;
  turnAvg: string;
  rollingAvg: string;
  sessionAvg: string;
  tools: string;
  errors: string;
  agents: string;
  runningTag: string;
  mcp: string;
  tasks: string;
  costEst: string;
  costBilled: string;
  cost: string;
  turnCost: string;
  costBreakdown: string;
  na: string;
  quotaLabel: string;
  quotaLeft: string;
  cachedTag: string;
  exhausted: string;
  disabled: string;
  weekly: string;
  fiveHour: string;
  daily: string;
  monthly: string;
  dirtyFlag: string;
  exclIdle: string;
  approvePending: string;
  queued: string;
  titleQueueSuffix: string;
  artifacts: string;
  over200k: string;
  sidPrefix: string;
  modePrefix: string;
  sandboxPrefix: string;
  sandboxOn: string;
  sandboxOff: string;
  inputErrorTitle: string;
  inputErrorHint: string;
}

const EN_LABELS: HudLabels = {
  agentStates: {
    idle: 'Idle',
    thinking: 'Thinking',
    working: 'Working',
    tool_use: 'Tool Use',
    reviewing: 'Reviewing',
    error: 'Error',
    initializing: 'Init',
    authenticating: 'Auth',
    unknown: 'Unknown',
  },
  context: 'Context',
  task: 'Task',
  session: 'Session',
  lastReq: 'Req',
  modelGen: 'Model',
  toolTime: 'ToolTime',
  active: 'Active',
  idle: 'Idle',
  inTok: 'In',
  outTok: 'Out',
  cacheRead: 'Cache',
  cacheHit: 'CacheHit',
  cacheWrite: 'CacheW',
  totalTok: 'Tot',
  ttft: 'TTFT',
  genSpeed: 'Gen',
  effSpeed: 'Eff',
  turnAvg: 'TurnAvg',
  rollingAvg: 'Avg',
  sessionAvg: 'SessAvg',
  tools: 'Tools',
  errors: 'Errors',
  agents: 'Agents',
  runningTag: 'run',
  mcp: 'MCP',
  tasks: 'BgTasks',
  costEst: 'Est. Cost',
  costBilled: 'Cost',
  cost: 'Cost',
  turnCost: 'Turn',
  costBreakdown: 'I/O/C',
  na: 'N/A',
  quotaLabel: 'Quota',
  quotaLeft: 'left',
  cachedTag: 'cached',
  exhausted: 'Exhausted',
  disabled: 'Disabled',
  weekly: 'Weekly',
  fiveHour: '5h',
  daily: 'Daily',
  monthly: 'Monthly',
  dirtyFlag: '*',
  exclIdle: 'excl.idle',
  approvePending: 'Approve?',
  queued: 'Queued',
  titleQueueSuffix: 'Q',
  artifacts: 'Artifacts',
  over200k: '>200K',
  sidPrefix: 'SID',
  modePrefix: 'mode',
  sandboxPrefix: 'sandbox',
  sandboxOn: 'on',
  sandboxOff: 'off',
  inputErrorTitle: 'HUD input parse error',
  inputErrorHint: 'Run agy-observability-hud doctor to inspect',
};

const ZH_LABELS: HudLabels = {
  agentStates: {
    idle: '空闲',
    thinking: '思考中',
    working: '工作中',
    tool_use: '调用工具',
    reviewing: '待确认',
    error: '错误',
    initializing: '初始化',
    authenticating: '认证中',
    unknown: '未知',
  },
  context: '上下文',
  task: '任务',
  session: '会话',
  lastReq: '请求',
  modelGen: '模型耗时',
  toolTime: '工具耗时',
  active: '活跃',
  idle: '空闲',
  inTok: '输入',
  outTok: '输出',
  cacheRead: '缓存读',
  cacheHit: '缓存命中',
  cacheWrite: '缓存写',
  totalTok: '累计',
  ttft: 'TTFT',
  genSpeed: '生成',
  effSpeed: '吞吐',
  turnAvg: '本轮均速',
  rollingAvg: '近期均速',
  sessionAvg: '会话均速',
  tools: '工具',
  errors: '错误',
  agents: '子代理',
  runningTag: '运行',
  mcp: 'MCP',
  tasks: '后台',
  costEst: '等效API',
  costBilled: '费用',
  cost: '费用',
  turnCost: '本轮',
  costBreakdown: '入/出/缓',
  na: 'N/A',
  quotaLabel: '额度',
  quotaLeft: '剩',
  cachedTag: '缓存',
  exhausted: '已耗尽',
  disabled: '已禁用',
  weekly: '每周',
  fiveHour: '5h',
  daily: '每日',
  monthly: '每月',
  dirtyFlag: '*',
  exclIdle: '不含空闲',
  approvePending: '待审批',
  queued: '排队',
  titleQueueSuffix: '排队',
  artifacts: '产物',
  over200k: '>200K',
  sidPrefix: '会话ID',
  modePrefix: '模式',
  sandboxPrefix: '沙箱',
  sandboxOn: '开',
  sandboxOff: '关',
  inputErrorTitle: 'HUD 输入解析异常',
  inputErrorHint: '运行 agy-observability-hud doctor 排查',
};

export function getLabels(lang: HudLanguage): HudLabels {
  return lang === 'zh' ? ZH_LABELS : EN_LABELS;
}

export function formatTokensCompact(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '--';
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    const m = value / 1_000_000;
    return `${m >= 10 ? m.toFixed(1) : m.toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (abs >= 1000) {
    const k = value / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(Math.round(value));
}

export function formatClockDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) {
    return '--';
  }
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatSubSecondDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) {
    return '--';
  }
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return formatClockDuration(ms);
}

export function formatCountdown(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return '--';
  }
  const totalMins = Math.floor(seconds / 60);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    return `${days}d${String(hours).padStart(2, '0')}h`;
  }
  if (hours > 0) {
    return `${hours}h${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m`;
}

export function formatUsd(usd: number | null, naText = 'N/A'): string {
  if (usd === null || !Number.isFinite(usd) || usd < 0) {
    return naText;
  }
  if (usd > 0 && usd < 0.01) {
    return '<$0.01';
  }
  return `$${usd.toFixed(2)}`;
}
