# Knowledge Graph — Overview

The Knowledge Graph (KG) is RIE's product and its intermediate representation. This section specifies it: node types (`NodeTypes.md`), edge types (`EdgeTypes.md`), the concrete schema and storage mapping (`GraphSchema.md`), how it's queried (`QueryModel.md`), and how it updates incrementally (`IncrementalUpdates.md`). Storage-engine choice is `10-ADR/ADR-007-GraphStorage-SQLite-Default.md`.

## What kind of graph

A **typed, directed property graph**:

- **Nodes** have a stable **ID**, one **Label** (`Repository`, `Directory`, `File`, `Module`, `Package`, `Symbol`), and **properties**.
- **Edges** are **directed**, have a **type** (`CONTAINS`, `IMPORTS`, `CALLS`, …), endpoints, and optional properties.
- The model is **language-neutral**: languages contribute detail via properties, not new labels (Principle P5).

This mirrors the property-graph model used by Cypher-based systems, which keeps a future migration to an embedded/server property-graph backend natural (`ADR-007`).

## Why a graph (not a database of tables, or a flat dump)

| Approach | Why not (for the core) |
|---|---|
| Flat text dump (repomix/gitingest) | No structure; not queryable; not reusable; not incremental. This is the *baseline we beat*. |
| Relational tables per concept | Works, but relationships are the primary query pattern; a graph model expresses "traverse from symbol to callers to importing modules" far more naturally. (We *store* in SQLite, but *model* as a graph — see `GraphSchema.md`.) |
| Vector store / embeddings | Great for fuzzy recall, lossy for structure. Complementary, not a substitute; an AI plugin may add embeddings *over* the graph later. |

The graph is the right model because **the questions are relational**: what calls this, what imports that, what depends on this package, what's the neighborhood of this symbol.

## What lives in the graph vs not

**In the graph:** structural facts about the code — files, modules, packages, symbols, and their containment/dependency/reference/hierarchy relationships.

**Not in the graph:**
- **Diagnostics** (parse errors, unresolved refs) → RunReport.
- **Timestamps, absolute paths, machine state** → excluded for determinism/portability.
- **AI-derived or probabilistic facts** → never in the core graph; a plugin may keep its own derived artifacts separately.
- **External package internals** → represented as `Package` nodes only.

## Shape at a glance

```mermaid
flowchart TB
    R((Repository)):::r --> D((Directory)):::d
    D --> D
    D --> F((File)):::f
    F --> M((Module)):::m
    M -->|DECLARES| S((Symbol)):::s
    M -->|IMPORTS| M
    M -->|IMPORTS| P((Package)):::p
    P -->|DEPENDS_ON| P
    S -->|CALLS / REFERENCES| S
    S -->|EXTENDS / IMPLEMENTS| S

    classDef r fill:#1168bd,color:#fff;
    classDef d fill:#8fb;
    classDef f fill:#bdf;
    classDef m fill:#fd9;
    classDef s fill:#e7d6ff;
    classDef p fill:#eee;
```

## Core guarantees

1. **Deterministic** — identical inputs produce an identical graph; IDs are content/structure-derived (`04-Domain/RepositoryEntities.md`).
2. **Versioned** — the schema carries a version; consumers can rely on it and migrate deliberately (`GraphSchema.md`, `12-Engineering-Standards/VersioningStrategy.md`).
3. **Portable** — persists in an embeddable store; no server required (`ADR-007`).
4. **Incremental** — updates as a delta proportional to change (`IncrementalUpdates.md`).
5. **Traceable** — every fact links back to source (file + span).
6. **Read-only to consumers** — plugins query, never mutate (`QueryModel.md`, Principle P6).

## Scale targets

| Repo size | Nodes (approx) | Edges (approx) | Target |
|---|---|---|---|
| Small (≤ 5k files) | 10⁴–10⁵ | 10⁵ | instant |
| Medium (≤ 50k files) | 10⁵–10⁶ | 10⁶–10⁷ | seconds (cold), sub-second (incremental) |
| Large (≤ 500k files, monorepo) | 10⁶–10⁷ | 10⁷–10⁸ | minutes (cold), seconds (incremental) on a laptop |

These drive storage/index and query decisions (`GraphSchema.md`, `QueryModel.md`, `13-Operations/Performance.md`). CALLS/REFERENCES dominate edge counts and get special indexing.

## Where to go next

- Concrete node catalog → `NodeTypes.md`
- Concrete edge catalog → `EdgeTypes.md`
- Physical schema, SQLite mapping, indexes, versioning → `GraphSchema.md`
- Query API & traversal semantics → `QueryModel.md`
- Incremental update algorithm → `IncrementalUpdates.md`
- Storage engine decision → `10-ADR/ADR-007-GraphStorage-SQLite-Default.md`
