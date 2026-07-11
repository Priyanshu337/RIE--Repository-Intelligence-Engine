# ADR-001: The Knowledge Graph as the Product & IR

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-002 (Plugins), ADR-003 (Determinism), ADR-004 (Pipeline), ADR-007 (Storage)
- **Principles upheld:** P1 (graph is the product), P2 (AI is output), P4 (compiler/IR)

## Context

RIE could be built many ways: a direct "repo → AI context" tool, a docs generator, a collection of analyzers. The foundational question is *what is the core artifact?* This decision defines RIE's identity and everything downstream.

## Decision

**The core artifact is a typed property graph of the repository — the Project Knowledge Graph — which serves simultaneously as (a) the product and (b) the pipeline's intermediate representation (IR). All outputs are derived from it.**

## Rationale

- **Reuse & composability (P1).** One analysis, many outputs. AI context, docs, diagrams, and intelligence all read the same graph instead of each re-analyzing source. This is the entire platform thesis.
- **The right model for the questions.** Code questions are relational ("what calls this," "what depends on that"); a graph expresses and answers them naturally (`05-KnowledgeGraph/GraphOverview.md`).
- **IR discipline (P4).** Treating the graph as an IR (LLVM-style) gives a clean seam between deterministic analysis (produces the IR) and variable backends (consume it), which is what lets AI be an *output* not the *engine* (P2).
- **Durable value.** A persisted, queryable, incrementally-updated graph is an asset that compounds; a one-shot text dump is not.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Direct repo→AI-context tool (no graph)** | Fastest to a demo | No reuse; every output re-analyzes; not a platform; undifferentiated from repomix | Rejected |
| **Flat text bundle as the artifact** | Trivial | Lossy, not queryable, not incremental — the baseline we beat | Rejected |
| **Relational tables (no graph model)** | Familiar | Awkward for traversal-heavy questions; loses the "graph" ergonomics | Rejected as the *model* (we still store in SQLite, but model as a graph) |
| **Vector embeddings as core** | Great fuzzy recall | Lossy for exact structure; non-deterministic; not a structural source of truth | Complementary, not core |

## Consequences

**Positive**
- Enables the plugin platform (ADR-002), deterministic core (ADR-003), and compiler pipeline (ADR-004).
- The graph schema becomes a first-class, versioned contract many consumers rely on.
- Incrementality and reuse are possible because there's a durable artifact to update and query.

**Negative / costs**
- Must design, version, and maintain a graph schema and query model (`05-KnowledgeGraph/`) — real up-front work.
- Storage/query engineering (`ADR-007`) is now core, not incidental.
- "Graph quality" becomes the thing to get right; a wrong/edge-poor graph undermines every output (addressed by accuracy metrics + honest `resolved`/`confidence`).

**Neutral**
- Defines RIE's identity: *"the knowledge graph is the product; AI is an output."*

## Evolution

The graph is designed to grow **additively** (new Kinds/Edges/Labels) as capabilities expand — intelligence overlays (V3), git/test overlays (future), all as graph extensions rather than new pipelines. The IR shape is stable; its vocabulary expands (`05-KnowledgeGraph/NodeTypes.md`, `12-Engineering-Standards/VersioningStrategy.md`).

## Revisit triggers

This is a foundational identity decision; revisiting it means rethinking the product. The realistic "revisit" is *scope of the graph* (what facts it holds), handled continuously via additive schema evolution, not a reversal of the graph-as-product thesis.
