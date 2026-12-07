/**
 * Configuration schema, defaults, workspace override resolution, and interactive setup wizard.
 *
 * Ownership & invariants:
 * - Global configuration resides under `${AGY_HUD_HOME:-~/.gemini/antigravity-cli/agy-observability-hud}/config.json`.
 * - Optional project overrides (`<projectDir>/.agy-observability-hud.json` or `.agents/agy-observability-hud.json`) merge non-destructively over global defaults.
 * - Out-of-range numeric thresholds and malformed values are clamped to safe defaults rather than throwing.
 *
 * @packageDocumentation
 */
export {};
