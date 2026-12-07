/**
 * Native `statusLine` stdin payload parser and bounded workspace metadata resolver.
 *
 * Ownership & invariants:
 * - Accepts untrusted JSON strings (including UTF-8 BOM or malformed payloads) without throwing.
 * - Normalizes camelCase and snake_case protocol variants across Antigravity CLI versions (`1.1.x`–`1.5.25+`), including `tool_confirmation_pending`, `exceeds_200k_tokens`, `pending_input_count`, `agent.name`, and `vim.mode`.
 * - Git and MCP discovery use bounded TTL caches and strict timeouts (`<= 80ms`), never inspecting MCP secrets or env vars.
 *
 * @packageDocumentation
 */
export {};
