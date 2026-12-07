import { HudLanguage } from '../config/schema.js';
import { NormalizedAgentState } from '../statusline/types.js';
import { sanitizeTerminalText, truncatePlainText } from './ansi.js';
import { getLabels } from './i18n.js';

export interface TerminalTitleInput {
  projectName: string;
  modelDisplayName: string;
  usedPercentage: number | null;
  state: NormalizedAgentState;
  toolConfirmationPending: boolean;
  pendingInputCount: number;
}

function formatTitleStateTag(input: TerminalTitleInput, language: HudLanguage): string {
  const labels = getLabels(language);
  if (input.toolConfirmationPending) {
    return `[! ${labels.approvePending}]`;
  }
  const label = labels.agentStates[input.state];
  if (input.state === 'error') {
    return `[x ${label}]`;
  }
  if (input.state === 'thinking' || input.state === 'working' || input.state === 'tool_use') {
    return `[* ${label}]`;
  }
  return `[${label}]`;
}

export function renderTerminalTitle(
  input: TerminalTitleInput,
  language: HudLanguage,
  asciiFallback = false,
): string {
  const labels = getLabels(language);
  const stateTag = formatTitleStateTag(input, language);
  const project = input.projectName
    ? truncatePlainText(sanitizeTerminalText(input.projectName), 22, asciiFallback)
    : '';
  const model = truncatePlainText(sanitizeTerminalText(input.modelDisplayName), 24, asciiFallback);
  const ctxPct = input.usedPercentage !== null ? `${Math.round(input.usedPercentage)}%` : null;
  const queueTag =
    input.pendingInputCount > 0 ? `+${input.pendingInputCount}${labels.titleQueueSuffix}` : null;
  const sep = asciiFallback ? ' | ' : ' · ';

  const parts = [stateTag, project, model, ctxPct, queueTag].filter((p): p is string => Boolean(p && p.length > 0));
  return truncatePlainText(parts.join(sep), 120, asciiFallback);
}
