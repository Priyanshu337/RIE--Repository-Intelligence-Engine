# ADR-004: Compiler-Inspired Pipeline Architecture

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-001 (Knowledge Graph as IR), ADR-003 (Determinism), `03-Architecture/HighLevelDesign.md`, `06-Pipeline/`
- **Principles upheld:** P3 (determinism), P4 (compiler-inspired), P5 (language-agnostic), P7 (incremental)

## Context

RIE must transform a messy, multi-language repository into a structured graph, reproducibly, incrementally, and extensibly across languages and outputs. We need an organizing architecture that:

- Separates concerns cleanly (parsing ≠ resolution ≠ output).
- Makes each step testable and cacheable.
- Supports many languages without core changes.
- Supports many outputs without re-analyzing source.

## Decision

**Structure the engine as a compiler:** `Frontend → Middle-end → IR → Backends`, where stages are **pure transformations over typed artifacts**, the **IR is the Knowledge Graph**, and **backends are plugins**.

Stages: Discovery → Classification → Language Detection → Parsing → AST Normalization → Semantic Analysis → Cross-file Linking → Graph Build → (Plugins).

## Rationale

- **Proven model.** Compilers are the canonical, decades-hardened design for staged transformation of structured input. We inherit its discipline: phase separation, IR, pass ordering.
- **One IR, many backends (LLVM's lesson).** A single graph IR means N outputs share one analysis instead of N re-implementations — the core of RIE's platform thesis (`ADR-001`).
- **Testability & caching.** Pure stages over typed artifacts are trivially unit-testable and content-cacheable, which is what makes determinism (P3) and incrementality (P7) achievable rather than aspirational.
- **Language pluggability.** The frontend/middle-end seams (grammar registry, normalization adapters, semantic adapters) let a language be *added* rather than *wired in* (P5).

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **Monolithic analyzer** (parse+resolve+emit interleaved) | Fewer moving parts initially | Untestable, uncacheable, not incremental, language branches everywhere | Rejected — violates P3/P4/P5/P7 |
| **Query-on-demand / lazy** (compute facts when a plugin asks) | Do less work | Non-deterministic caching, hard to reason about, poor for "build the whole graph" product | Rejected as the core model (query layer is lazy *over* a built graph instead) |
| **LSP-based** (drive language servers for semantics) | Deep per-language semantics for free | Heavyweight, per-language servers, not designed for whole-repo batch, poor determinism | Rejected (LSP is a different shape; see NonGoals) |
| **AI-driven extraction** (ask an LLM for structure) | Fast to prototype | Non-deterministic, costly, unverifiable — violates P2/P3 | Rejected outright |

## Consequences

**Positive**
- Clear mental model; each stage has one job (`06-Pipeline/`).
- Determinism and incrementality fall out of pure stages + content addressing.
- New languages and new outputs are additive.

**Negative / costs**
- More explicit stage/artifact plumbing than a monolith (mitigated: the plumbing *is* the testability/cacheability we want).
- A global linking join is unavoidable (semantics are cross-file) — a potential bottleneck, mitigated by operating on compact `FileFacts` and by incremental affected-set relinking.

**Neutral**
- Requires defining and versioning inter-stage artifacts (documented in `03-Architecture/DataFlow.md`).

## Evolution

- **V1–V3:** stages as in-process function passes.
- **V4:** the same stages drive watch-mode incrementality (`tree.edit()` + delta pipeline).
- **V5:** stages can be distributed across workers (frontend is embarrassingly parallel; linking is the join) without changing the model (`15-Platform-Evolution/`).

The phase model and IR boundary are intended to be **permanent**; what changes over time is stage *implementations* and *where* they run, not the shape.

## Revisit triggers

Reopen if a compelling need for on-demand/lazy analysis emerges that the "lazy query layer over an eagerly-built graph" cannot serve, or if the global linking join becomes an unfixable bottleneck at target scale.
