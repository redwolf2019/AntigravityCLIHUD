/**
 * Safe plugin installation, configuration backup/restoration, enable/disable toggle, and diagnostics.
 *
 * Ownership & invariants:
 * - Never writes over corrupt/unparseable `settings.json`; creates timestamped backups before any mutation.
 * - Refuses to overwrite an existing third-party `statusLine` or `title` without `--force`, and preserves originals in `previous-statusline.json` / `previous-title.json` for exact restoration on uninstall.
 * - Never triggers `agy -p` quota sync automatically on install unless `--sync-quota` is explicitly passed; defaults strictly to passive native `stdin.quota` consumption for zero account-risk footprint.
 * - Installs compiled artifacts (`dist/`, `bin/`, `skills/`, manifests) to `~/.gemini/config/plugins/agy-observability-hud` without touching unrelated plugins or credentials.
 *
 * @packageDocumentation
 */
export {};
