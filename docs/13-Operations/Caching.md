# Caching (Incremental Analysis)

The content-addressed cache is what makes RIE incremental (Principle P7) and fast on re-runs. It is also the "state" layer people ask about — RIE's durable state is the graph + this cache. Decision & rationale: `10-ADR/ADR-009-Incremental-ContentAddressed-Cache.md`. Update algorithm: `05-KnowledgeGraph/IncrementalUpdates.md`.

## What is cached

Each **stage artifact** is cacheable because stages are pure functions of `(input, config, version)`:

| Cached artifact | Key inputs |
|---|---|
| ParseTree / normalized AST (per file) | file `contentHash` + grammar/adapter version |
| FileFacts (per file) | normalized AST hash + semantic-adapter version |
| Manifest-derived package data | manifest `contentHash` |
| Run manifest | map of `path → contentHash → artifact keys` from last run |

The **graph itself** is persisted separately in the `GraphStore` (`05-KnowledgeGraph/GraphSchema.md`); the cache accelerates *rebuilding/patching* it.

## Content-addressed keys

A cache key is a hash of everything that can change the output:

```
key = H( artifactKind, fileContentHash, analysisConfigSubset, stageVersion, grammarVersion )
```

- **Content, not timestamps** — determinism (P3); a touched-but-unchanged file is a cache hit.
- **Config subset** — only *analysis-affecting* config participates (e.g. `languages.enable`), so cosmetic config (log level) never invalidates (`12-Engineering-Standards/ConfigurationManagement.md`). The run-level versionKey concretely includes: engine version, graph schema version, facts stage version, enabled `language@grammarVersion` pairs, the sorted effective exclude set (config ∪ `.rieignore`), and a hash of the resolved per-directory tsconfig alias index — hashing the *resolved* tables means even an edit to an out-of-scan-root `extends` target invalidates correctly.
- **Stage/grammar version** — bumping analysis logic or a grammar correctly invalidates stale entries. History: `FACTS_STAGE_VERSION` `"3"` (2026-07) — chunked parse input for >32KB files; 32–65K sources could previously cache silently-truncated `"partial"` facts under an unchanged content hash, so all cached facts re-parse once after the upgrade.

This is the same idea as Turborepo/Bazel task caching, applied per file-stage.

## Cache flow

```mermaid
flowchart TB
    file["file + contentHash"] --> key[compute cache key]
    key --> lookup{cache hit?}
    lookup -->|yes| reuse[reuse artifact — skip stage]
    lookup -->|no| run[run stage] --> store[store artifact under key]
    reuse --> next[next stage]
    store --> next
```

On a re-scan, unchanged files hit at every per-file stage; only changed files do real work, then linking runs for the affected set (`05-KnowledgeGraph/IncrementalUpdates.md`).

## Storage layout

```
.rie/cache/
├── manifest.json         path → contentHash → { artifactKeys }
├── objects/<hash>        content-addressed artifact blobs
└── meta.json             cache format version, engine version
```

- Located at repo root; **safe to delete** (only affects speed) and **safe to gitignore**.
- Blobs are content-addressed → natural dedup (identical files share cache entries).

## Correctness guarantees

1. **Cache never changes results** — a hit must be indistinguishable from recomputation. Guaranteed by keying on all output-affecting inputs.
2. **Version-gated** — a cache-format or stage-version mismatch invalidates affected entries (or the whole cache) rather than risking a stale read.
3. **Fallback is always correct** — missing/corrupt/invalid cache ⇒ cold recompute (the graph is derived; nothing is lost). `rie scan --no-cache` forces this.

## Eviction & size management

- **Scope-based pruning:** entries for files no longer in the repo are pruned during incremental runs.
- **Size cap (optional):** an LRU cap on `objects/` with eviction; capped by count/bytes via config.
- **GC command:** `rie cache prune` / `rie cache clear` for manual control.
- Cache size is bounded by repo size × a small constant; typically far smaller than the graph.

## Determinism interplay

Caching and determinism are mutually reinforcing: determinism *enables* safe caching (pure stages), and the cache key *encodes* the determinism inputs. The "incremental == cold" property test (`09-Implementation/TestingStrategy.md`) is precisely a cache-correctness test.

## Watch mode & the cache

In `rie watch`/V4, the cache + in-memory prior trees enable millisecond incremental updates: unchanged files are never re-touched, and the actively-edited file uses Tree-sitter `tree.edit()` on top of its cached prior tree (`06-Pipeline/ParserArchitecture.md`).

## Reviewer checklist

1. Keys hash content + analysis-config subset + stage/grammar versions (no timestamps).
2. A cache hit is provably equivalent to recomputation.
3. Missing/invalid cache degrades to a correct cold scan.
4. Cosmetic config changes don't invalidate; analysis config does.
5. Cache is deletable/gitignorable with no correctness impact.
