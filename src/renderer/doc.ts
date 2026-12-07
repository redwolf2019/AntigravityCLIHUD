/**
 * Terminal HUD renderer with grapheme-aware ANSI width measurement, two-tier cockpit grouping, theme adaptation, glyph fallback, and i18n.
 *
 * Ownership & invariants:
 * - Sanitizes all untrusted external strings (including VT control sequences, C0/C1 controls, and Unicode Bidi spoofing marks) before emitting terminal output.
 * - Measures display width by Unicode grapheme clusters (`Intl.Segmenter` + `Emoji_Presentation`), guaranteeing `visibleWidth(line) <= targetWidth`, zero dangling ANSI SGR sequences, and zero split surrogate pairs across all widths and modes.
 * - Places agent state / approval badge leftmost on L1 followed by model + repo/branch core anchor with surplus backfill and graceful Tier-2 degradation, using two-tier spacing (double-space intra-group, single `│` inter-group).
 * - Uses quiet-cockpit theming (terminal default `\x1b[39m` foreground, muted static labels, reserved warning/critical colors with 16-color/256-color/`FORCE_COLOR`/`COLORFGBG` adaptation, and non-color alert glyphs); progress bars clamp non-extreme percentages to `[1, cells - 1]`.
 * - Prioritizes the active model quota bucket first, formats reset countdowns with explicit units (`↻ 1h25m` / `rst 1h25m`), shows readable cache age badges, preserves `+N` overflow summaries at narrow widths, collapses cold-start `compact`/`full` views, and renders an explicit 2-line diagnostic notice when `validInput === false`.
 * - Suppresses unavailable `TTFT` placeholders in compact mode until upstream emits real TTFT timestamps; emits single-line plain-text `title` output with localized queue suffix and ASCII fallback.
 *
 * @packageDocumentation
 */
export {};
