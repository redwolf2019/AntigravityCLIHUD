/**
 * Root architectural contract for `agy-observability-hud`.
 *
 * Data flows strictly unidirectionally on the hot render path:
 * `stdin JSON + transcript.jsonl + hooks state -> Normalizer -> Metrics Engine -> Session State Store -> HUD Renderer -> stdout`.
 *
 * Hot-path invariants:
 * - No network I/O during `statusLine` rendering; external quota relies on `stdin.quota` or bounded-TTL local cache.
 * - `stdout` emits only the rendered HUD (or hook JSON protocol response); diagnostics write to `stderr` or log files only when debug is enabled.
 * - Unhandled external input never crashes the host CLI; failures degrade safely with `N/A`/`--` or exit `0`.
 *
 * @packageDocumentation
 */
export {};
