/**
 * Bounded incremental JSONL reader for Antigravity CLI conversation transcripts.
 *
 * Ownership & invariants:
 * - Reads strictly from `previousOffset` up to `maxReadBytes` per tick using `fs.openSync` / `fs.readSync`.
 * - Never loads arbitrarily large transcripts into memory; when jumping forward on a large file, probes the first line for `sessionStartedAtMs` before skipping to the bounded tail.
 * - Handles partial trailing lines without advancing `nextOffset` past incomplete JSON writes, and resets cleanly if the transcript shrinks.
 *
 * @packageDocumentation
 */
export {};
