# ADR-007: Graph Storage — `GraphStore` Abstraction with SQLite Default

- **Status:** Accepted
- **Date:** 2026-07
- **Deciders:** RIE maintainer(s)
- **Related:** ADR-001 (Knowledge Graph), ADR-003 (Deterministic Analysis), `05-KnowledgeGraph/GraphSchema.md`
- **Principles upheld:** P1 (graph is the product), P3 (determinism), P10 (portable, no infra)

## Context

The Knowledge Graph must be **persisted** and **queried**. Requirements:

1. **Embeddable / zero-infrastructure** — V1 is a local CLI; no server to install (P10).
2. **Portable across runtimes** — the same store must work in Node (CLI), WASM (VS Code V4, browser), and later a server (V5).
3. **Deterministic & ACID** — reliable, transactional delta application for incremental updates (P3).
4. **Query patterns are relational/graph** — adjacency and bounded traversal (`05-KnowledgeGraph/QueryModel.md`).
5. **Scale** — up to ~10⁷ nodes / 10⁸ edges on a laptop.
6. **Longevity / low lock-in risk** — this is foundational; a bad bet is expensive to unwind.

A natural candidate was **Kùzu**, an embedded property-graph database with Cypher. However, **research at design time found Kùzu was archived** (with a community fork, LadybugDB, emerging). Betting the foundation on a just-archived engine is exactly the lock-in risk requirement 6 warns against.

## Decision

**Define storage behind a `GraphStore` interface, and ship SQLite as the default backend.**

- The core (`@priyanshu-dev0104/rie-core`) depends **only** on the `GraphStore` interface (`03-Architecture/ModuleBoundaries.md`); it never imports a concrete store.
- The **default implementation** is SQLite: `better-sqlite3` (native) in the CLI, `wa-sqlite` (WASM) in editor/browser. Schema and query realization in `05-KnowledgeGraph/GraphSchema.md`.
- Alternate backends (embedded property graph, server graph DB, in-memory) are **pluggable** implementations of the same interface, selected at the composition root.

## Rationale

- **Portability:** SQLite has first-class native *and* WASM builds, so one schema serves CLI, VS Code (V4), and browser — a direct payoff for the roadmap.
- **Maturity & longevity:** SQLite is among the most deployed, best-tested pieces of software in existence. Zero archival/lock-in risk.
- **ACID + performance:** transactional deltas (incremental correctness), WAL mode, memory-mapped reads, and fast bulk inserts.
- **"Graph on relational" is well-trodden:** node/edge tables + indexes + recursive CTEs express our bounded-traversal query model efficiently (`QueryModel.md`). We *model* a property graph; we *store* it in SQLite.
- **Abstraction de-risks the future:** because the core only sees `GraphStore`, we can adopt a real property-graph engine later **without touching the core** — the whole point of the interface.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Kùzu (embedded property graph, Cypher)** | Ergonomic graph queries; columnar; fast analytics | **Archived** at design time; C++ native dep complicates WASM/cross-platform; lock-in risk | Rejected as default; allowed as pluggable backend via its fork if it matures |
| **LadybugDB (Kùzu fork)** | Continuity of Kùzu; permissive license | Young; uncertain longevity; same native/WASM concerns | Deferred; candidate pluggable backend |
| **DuckDB** | Fast analytical SQL; embeddable | Analytical/OLAP focus, not graph-traversal; heavier for our access pattern | Rejected for default |
| **In-memory graph + JSON/binary snapshot** | Simplest; no dep | Doesn't scale to large repos; manual indexing; no ACID; reload cost | Rejected (kept as test/tiny-repo backend) |
| **Embedded key-value (RocksDB/LMDB)** | Fast; embeddable | We'd hand-build indexing, queries, transactions atop it — reinventing a DB | Rejected |
| **Neo4j / Memgraph (server)** | True graph DB; Cypher; scales | Requires a running server; violates P10 for V1 | Deferred to V5 pluggable backend |
| **Vector store** | Semantic recall | Lossy for exact structure; not a structural store | Complementary, not the core store |

## Consequences

**Positive**
- Zero-infra, portable, reproducible storage that runs everywhere the roadmap needs.
- No lock-in; storage engine is swappable behind one interface.
- Incremental deltas are ACID; `file_id`-keyed rows make invalidation O(change) (`05-KnowledgeGraph/IncrementalUpdates.md`).

**Negative / costs**
- Graph traversals are recursive CTEs, less ergonomic than native Cypher (mitigated: the `GraphQuery` API hides SQL; common traversals are pre-written and indexed).
- Very deep/broad traversals are less optimized than a purpose-built graph engine (mitigated: mandatory depth bounds + budgets in `QueryModel.md`; heavy workloads can opt into a graph backend).
- Native `better-sqlite3` needs prebuilt binaries per platform (mitigated: prebuilds + WASM fallback; `14-Infrastructure/PackagingAndDistribution.md`).

**Neutral**
- We maintain a schema mapping (logical graph ↔ SQLite tables). Documented and versioned (`GraphSchema.md`).

## Evolution

```mermaid
flowchart LR
    v1["V1–V4: SQLite<br/>(native + WASM)"] --> opt["Optional: embedded property graph<br/>(LadybugDB) for heavy analytics"]
    v1 --> v5["V5: server graph DB<br/>(Neo4j/Memgraph) behind same GraphStore"]
```

- **V1–V4:** SQLite everywhere.
- **When justified:** add an embedded property-graph backend for analytics-heavy intelligence (V3+) — behind `GraphStore`, opt-in.
- **V5:** a server-backed `GraphStore` for multi-user/team scale; core unchanged (`15-Platform-Evolution/HostedPlatform.md`).

## Revisit triggers

Reopen this ADR if: (a) traversal ergonomics/performance become a real bottleneck measured against `13-Operations/Performance.md` budgets; (b) a mature, permissively-licensed embedded property graph with solid native+WASM support proves out; or (c) V5 requirements make a server store the sensible default for hosted deployments.
