export type QuotaProviderFamily = 'google' | 'claude_gpt' | 'anthropic' | 'openai' | 'other';
export type QuotaWindowKind = '5h' | 'weekly' | 'daily' | 'monthly' | 'other';
export type QuotaAlertLevel = 'ok' | 'warn' | 'critical' | 'exhausted' | 'disabled';

export interface NormalizedQuotaBucket {
  id: string;
  label: string;
  groupName: string | null;
  providerFamily: QuotaProviderFamily;
  windowKind: QuotaWindowKind;
  windowLabel: string;
  remainingPct: number | null;
  remainingAmount: number | null;
  limitAmount: number | null;
  resetTimeIso: string | null;
  resetInSeconds: number | null;
  disabled: boolean;
  exhausted: boolean;
  alertLevel: QuotaAlertLevel;
}

export interface QuotaSummary {
  source: 'native' | 'cache' | 'none';
  updatedAtMs: number | null;
  buckets: NormalizedQuotaBucket[];
  currentModelBucket: NormalizedQuotaBucket | null;
  highestAlert: QuotaAlertLevel;
}
