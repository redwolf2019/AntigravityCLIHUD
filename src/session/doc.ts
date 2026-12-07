/**
 * Per-session persistent state store and passive Antigravity lifecycle hook handler.
 *
 * Ownership & invariants:
 * - Sessions are keyed by sanitized `sessionId` (SHA-256 fallback for unsafe identifiers) preventing path traversal and cross-session state pollution.
 * - Persistence uses atomic temp-file writes (`renameSync`) guarded by a short bounded advisory lock (`<= 100ms` wait, `500ms` stale break) for concurrent `statusLine` and hook invocations.
 * - Hooks never register `PreToolUse` and never mutate tool permissions; `Stop` returns `{"decision":"allow"}` and all other passive events return `{}`.
 *
 * @packageDocumentation
 */
export {};
