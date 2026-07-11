# ADR-003: Deterministic Analysis (AI at the Edge Only)

- **Status:** Accepted
- **Date:** 2026-07
- **Related:** ADR-001 (Knowledge Graph), ADR-004 (Pipeline), ADR-009 (Cache)
- **Principles upheld:** P2 (AI is output), P3 (determinism), P7 (incremental via caching)

## Context

RIE builds structural knowledge from code. It could use LLMs to *extract* that structure ("ask the model what this file imports/calls"), or it could extract it deterministically via parsing + static analysis. This choice affects reproducibility, trust, cost, speed, offline use, and testability — and it defines the boundary where AI is allowed.

## Decision

**Graph construction is fully deterministic: same inputs (repo content + config + versions) → same graph. No AI/LLM, network, randomness, or wall-clock enters the core pipeline. AI is confined to output plugins, explicitly labeled non-deterministic.**

## Rationale

- **Reproducibility & trust (P3).** A structural claim ("X calls Y") must be verifiable and stable, not a model's guess that varies run to run.
- **Caching & incrementality (P7).** Determinism is what makes content-addressed caching *correct* (`ADR-009`); a cache hit equals recomputation only because stages are pure.
- **Testability.** Deterministic outputs enable golden-file and property testing (graph-hash equality) — impossible with probabilistic extraction (`09-Implementation/TestingStrategy.md`).
- **Cost & offline.** No per-scan token cost; works with no network.
- **Clear AI boundary (P2).** AI becomes a *consumer* of trustworthy structure (shaping context, writing prose) rather than the *source* of structure — which is exactly where LLMs add value without undermining correctness.

## Alternatives considered

| Alternative | Pros | Cons | Verdict |
|---|---|---|---|
| **LLM-based structure extraction** | Fast to prototype; handles exotic languages loosely | Non-deterministic, costly, unverifiable, online-only, untestable — breaks caching & trust | Rejected for the core |
| **Hybrid: deterministic + LLM "fill gaps" in the graph** | Might improve recall on hard cases | Injects non-determinism into the core artifact; which edges are "real"? | Rejected in core (an LLM plugin may produce *separate* derived artifacts, clearly marked) |
| **Deterministic only, no AI anywhere** | Purest | Forgoes genuine LLM value (great prose, Q&A) | Rejected — AI is valuable *at the edge* |

## Consequences

**Positive**
- Reproducible, cacheable, testable, offline, free core.
- A crisp, enforceable boundary: core = deterministic; plugins = may be probabilistic (and say so).
- The graph is trustworthy — "absence of an edge means not-established, not model-missed."

**Negative / costs**
- Deterministic analysis is *harder to build* than prompting a model (real parsers, resolvers per language) — but it's the right foundation.
- Structural recall is bounded by static analysis quality, not model cleverness (mitigated: honest `resolved`/`confidence`; per-language depth improves over time; NonGoal: not compiler-grade type inference).
- Enforcing "no clock/random/network in core" requires discipline (mitigated: lint rules + property tests, `12-Engineering-Standards/CodingStandards.md`).

**Neutral**
- Every AI-using plugin must set `deterministic:false` and is treated accordingly (`ADR-011`).

## Evolution

- **V1+:** deterministic core; AI in the `ai-context` plugin at the edge.
- **Later:** more/better deterministic semantics per language (V2+); more AI-backed *plugins* — but the core never becomes non-deterministic. If an AI-derived overlay is ever desired, it lives as a *separate, labeled* artifact beside the deterministic graph, never merged into it silently.

## Revisit triggers

Reopen only if deterministic static analysis proves fundamentally inadequate for a core use case *and* an AI approach can be made reproducible/verifiable enough to preserve caching and trust — a high bar. The default answer remains: deterministic core, AI at the edge.
