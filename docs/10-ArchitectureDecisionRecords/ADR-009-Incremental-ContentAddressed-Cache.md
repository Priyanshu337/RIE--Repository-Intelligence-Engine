# ADR-009: Content-Addressed Incremental Cache

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-003 (Determinism), ADR-004 (Pipeline), `13-Operations/Caching.md`, `05-KnowledgeGraph/IncrementalUpdates.md`
- **Principles upheld:** P3 (determinism), P7 (incremental), P10 (portable)

## Context

RIE must be fast on re-runs and viable on large monorepos and in editor watch mode (P7). A full re-scan on every invocation is untenable. We need an incrementality mechanism that is **correct** (never produces a different result than a cold run) and **portable** (no external service).

## Decision

**Cache each pure stage's output in a content-addressed store, keyed by a hash of all output-affecting inputs, and drive incremental updates from a run manifest of file content hashes.**

Key = `H(artifactKind, fileContentHash, analysisConfigSubset, stageVersion, grammarVersion)`. A run compares file hashes to the previous manifest to compute `changed/added/removed`, reprocesses only changed files, re-links the affected set, and patches the graph with a delta.

## Rationale

- **Correctness from purity + content addressing (P3).** Stages are pure functions; hashing all their inputs guarantees a cache hit equals recomputation. Determinism is what makes caching safe.
- **Work ∝ change (P7).** Only changed files re-run per-file stages; linking re-runs for changed + dependents; the graph is patched, not rebuilt (`05-KnowledgeGraph/IncrementalUpdates.md`).
- **Portable (P10).** A local content-addressed blob store (files under `.rie/cache/`) needs no service; it's the same idea as Turborepo/Bazel task caching.
- **Version-safe.** Stage/grammar/config versions in the key mean logic changes invalidate stale entries automatically — no manual cache busting.
- **Always recoverable.** Missing/corrupt cache ⇒ cold recompute (the graph is derived; nothing is lost).

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **No cache (always cold)** | Simplest; trivially correct | Too slow on large repos; no watch mode | Rejected |
| **Timestamp/mtime-based invalidation** | Cheap check | Unreliable (touch without change; clock skew); non-deterministic | Rejected (content hashing instead) |
| **Whole-graph snapshot diffing** | Conceptually simple | Recompute-then-diff is expensive; misses the point of skipping work | Rejected |
| **In-memory only cache** | Fast within a run | No cross-run reuse; useless for CLI re-invocation | Insufficient (we persist) |
| **External cache service** | Shared caching | Violates P10 for V1; ops burden | Deferred to V5 (shared object-store cache) |

## Consequences

**Positive**
- Fast re-runs (target ≥10× incremental speedup) and viable watch mode.
- Correctness guaranteed by the "incremental == cold" property test (`09-Implementation/TestingStrategy.md`).
- Portable, deletable, gitignorable; no infra.

**Negative / costs**
- Cache management (size caps, pruning) needed (mitigated: scope-based pruning + optional LRU + `rie cache` commands).
- Correctness depends on hashing *all* output-affecting inputs — a missed input would be a stale-read bug (mitigated: the property test would catch it; keys are reviewed).
- Worst-case incremental (editing a hub imported everywhere) still touches many dependents (mitigated: bounded by dependents, not repo; debounce/batch in watch mode).

**Neutral**
- Establishes the `.rie/cache/` layout + run manifest as part of RIE's on-disk state.

## Evolution

- **V1–V4:** local content-addressed cache; watch mode reuses it + Tree-sitter `tree.edit()` for sub-file incrementality.
- **V5:** a **shared, object-storage-backed** content-addressed cache keyed identically — identical inputs across users/runs reuse results (cross-tenant reuse only for content-identical, non-sensitive artifacts, with care) — `14-Infrastructure/HostedPlatformInfra.md`.

## Revisit triggers

Reopen if the "incremental == cold" invariant proves hard to maintain as semantics deepen (would push toward coarser invalidation), or if cache correctness bugs recur (would tighten key derivation / add cache verification modes).
