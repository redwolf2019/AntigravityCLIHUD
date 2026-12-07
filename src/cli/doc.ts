/**
 * CLI entrypoint, bounded stdin reader, and statusLine/hook execution router.
 *
 * Ownership & invariants:
 * - Hot render path (`render` / default mode) writes strictly the rendered HUD to `stdout` and always exits `0` even on malformed input.
 * - Non-blocking stdin reader returns immediately on TTY and bounds wait with a short timeout.
 * - Supports `render`, `title`, `hook`, `install`, `uninstall`, `enable`, `disable`, `doctor`, `sync-quota`, `sync-pricing`, `stats`, `config`, and `configure`.
 *
 * @packageDocumentation
 */
export {};
