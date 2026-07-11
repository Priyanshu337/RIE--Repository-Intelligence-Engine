# Data Flow

This document traces the **artifacts** that move through RIE — what each stage consumes, produces, and caches — so implementers know exactly what data structure crosses each boundary. Stage *behavior* is detailed in `06-Pipeline/`; here we focus on the **data**.

## Principle: typed artifacts between pure stages

Every stage is a pure function `artifactᵢₙ + config + version → artifactₒᵤₜ`. Each artifact is:

- **Serializable** — so it can be cached and inspected.
- **Content-addressable** — keyed by a hash of its inputs, enabling incremental skips (`13-Operations/Caching.md`).
- **Versioned** — tagged with the producing stage's version, so cache entries invalidate when logic changes.

## End-to-end artifact flow

```mermaid
flowchart TB
    repo[(Repository bytes)]:::io
    repo --> A
    A["① Discovery"] -->|FileSet| B["② Classification"]
    B -->|ClassifiedFileSet| C["③ Language detection"]
    C -->|LanguageAssignment| D["④ Parsing"]
    D -->|ParseTree / CST per file| E["⑤ AST normalization"]
    E -->|Normalized AST per file| F["⑥ Semantic analysis"]
    F -->|FileFacts: symbols + refs + local edges| G["⑦ Cross-file linking"]
    G -->|ResolvedEdges| H["⑧ Graph build"]
    H -->|Nodes + Edges| KG[(Knowledge Graph<br/>in GraphStore)]:::io
    KG -->|Query results| P["⑨ Plugins"]
    P --> OUT[/Outputs/]:::io

    classDef io fill:#eef,stroke:#77a;
```

## Artifact reference

| # | Stage | Input | Output artifact | Shape (essentials) |
|---|---|---|---|---|
| ① | Discovery | Repo root + ignore rules | **FileSet** | `[{ path, size, contentHash, mtime? }]` (sorted, deterministic) |
| ② | Classification | FileSet | **ClassifiedFileSet** | each file tagged: `source \| config \| doc \| data \| binary \| generated \| vendor` |
| ③ | Language detection | ClassifiedFileSet (source only) | **LanguageAssignment** | `path → { language, grammarId, confidence }` |
| ④ | Parsing | LanguageAssignment + file bytes | **ParseTree (CST)** per file | Tree-sitter tree; may include error nodes (fail-soft) |
| ⑤ | AST normalization | ParseTree | **Normalized AST** per file | language-neutral node kinds + spans + language-specific props |
| ⑥ | Semantic analysis | Normalized AST | **FileFacts** per file | `{ symbols[], references[], imports[], exports[], intraFileEdges[] }` |
| ⑦ | Cross-file linking | All FileFacts | **ResolvedEdges** | import/reference edges resolved to target symbol IDs |
| ⑧ | Graph build | FileFacts + ResolvedEdges | **Graph delta** (nodes + edges) | typed per `05-KnowledgeGraph/GraphSchema.md` |
| ⑨ | Plugins | Graph query results | **Outputs** | bundle / markdown / mermaid / json — per plugin |

## Identity & keys (why the graph is stable)

Determinism (P3) requires that "the same thing" gets "the same ID" across runs:

- **File node ID** = hash of repo-relative path (path is the stable identity of a file's *slot*; content changes update properties, not identity).
- **Symbol node ID** = stable key derived from `(fileId, qualifiedName, symbolKind, disambiguator)` — not from parse order.
- **Edge ID** = `(type, sourceId, targetId, [ordinal])`.

Because IDs are content/structure-derived rather than sequence-derived, an unchanged file yields an identical subgraph, which is the foundation of incrementality.

## Phase boundaries & parallelism

```mermaid
flowchart LR
    subgraph PerFile["Per-file · parallelizable (worker pool)"]
      direction TB
      p4[Parse] --> p5[Normalize] --> p6[Semantic analysis]
    end
    subgraph Join["Whole-repo · join step"]
      p7[Cross-file linking] --> p8[Graph build]
    end
    Disc[Discovery + classification + detection] --> PerFile --> Join --> Store[(GraphStore)]
```

- Stages ④–⑥ are **per-file and embarrassingly parallel** — run across worker threads. Because each is pure and IDs are content-derived, parallel execution is still deterministic (results are merged in sorted order). See `13-Operations/ConcurrencyAndJobs.md`.
- Stages ⑦–⑧ are a **join**: linking needs all files' exported symbols. This is the one global step; it operates on the compact `FileFacts`, not raw source, to keep it cheap.

## Incremental data flow (re-scan after an edit)

```mermaid
flowchart TB
    change["Changed files (hash differs)"] --> reparse[Re-run ④–⑥ for changed files only]
    reparse --> affected["Compute affected set:<br/>changed files + their dependents"]
    affected --> relink[Re-run ⑦ for affected set]
    relink --> patch[Apply graph delta:<br/>upsert changed nodes/edges, prune orphans]
    patch --> KG[(Updated Knowledge Graph)]
    unchanged["Unchanged files"] -. reuse cached FileFacts .-> relink
```

Only files whose `contentHash` changed are re-parsed. Linking re-runs for the change set **plus dependents** (files that import from a changed file). The graph is **patched** with a delta rather than rebuilt. Details and the dependents-computation: `05-KnowledgeGraph/IncrementalUpdates.md`.

## Data at rest

| Data | Location | Format | Notes |
|---|---|---|---|
| Knowledge Graph | `.rie/graph.db` (default) | SQLite (node/edge/property tables) | Portable; queryable via the GraphStore API |
| Incremental cache | `.rie/cache/` | content-addressed blobs + manifest | Safe to delete; only affects speed |
| Run metadata / report | `.rie/runs/` | JSON | Timings, diagnostics, versions (for observability) |
| Config | `rie.config.*` (repo root) | JSON/TS/YAML | Layered & schema-validated (`08-CLI/Configuration.md`) |

`.rie/` lives at the repo root and is safe to `.gitignore`. Nothing here is required to be committed; a fresh scan reconstructs everything.

## Data privacy note

Source content never leaves the machine during graph construction (P2, P9). The only path where repository-derived data may cross the network is an **AI output plugin** explicitly invoked by the user, sending a *derived context bundle* (not the raw repo) to an LLM the user configured. See `13-Operations/Security.md`.

## What a reviewer should verify

1. Every inter-stage artifact is serializable and has a content-derived cache key.
2. Node/edge IDs are structure-derived, not insertion-ordered.
3. Parallel per-file execution produces identical graphs to serial execution.
4. Incremental re-scan touches only changed files + dependents.
