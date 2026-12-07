/**
 * Pure metrics engine computing token speeds, TTFT, context pressure, multi-turn timings, and cost estimates.
 *
 * Ownership & invariants:
 * - Never fabricates unavailable TTFT, generation speeds, quotas, or unpriced model rates; unavailable metrics yield `null`.
 * - Pricing lookup strictly follows `stdin.cost` -> `config.customPricing` -> non-expired local `pricing-cache.json` (synced offline from LiteLLM via `sync-pricing`) -> built-in catalog; render hot paths never issue network calls.
 * - Explicitly separates streaming `generationSpeedTokPerSec` (requires TTFT) from `effectiveThroughputTokPerSec` (full request span) and `sessionAvgActiveTokPerSec` (excludes idle wait).
 * - Context window occupancy derives strictly from active prompt/response tokens, never cumulative session totals.
 * - Subscription plan cost estimates are tagged `api_equivalent_estimate` rather than actual billed charges.
 *
 * @packageDocumentation
 */
export {};
