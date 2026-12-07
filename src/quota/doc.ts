/**
 * Multi-provider quota normalization and bounded-TTL local cache management.
 *
 * Ownership & invariants:
 * - Accepts native `stdin.quota` maps, `agy -p "/quota"` group structures, and bucket arrays across CLI versions.
 * - Never fabricates missing windows (e.g., daily/weekly) or percentages; dynamically recomputes `resetInSeconds` from `resetTimeIso` relative to `nowMs`.
 * - Hot render path only reads `stdin.quota` or non-expired `quota-cache.json`; `syncQuotaFromCli()` executes out-of-band only on explicit CLI subcommands.
 *
 * @packageDocumentation
 */
export {};
