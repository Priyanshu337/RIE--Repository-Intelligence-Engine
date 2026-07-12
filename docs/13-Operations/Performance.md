# Performance

Performance targets, techniques, measurement, and known bottlenecks. RIE must be usable on large monorepos on a laptop (TG-7) without sacrificing determinism (P3). Concurrency mechanics: `ConcurrencyAndJobs.md`. Caching: `Caching.md`.

## Targets (budgets)

Initial hypotheses, calibrated by the benchmark harness (`00-Overview/SuccessMetrics.md`):

| Metric | Target |
|---|---|
| Cold-scan throughput | ≥ 10k files/min on a commodity laptop (baseline) |
| Incremental re-scan | ≥ 10× faster than cold for a small change |
| Large monorepo (≤ 500k files) | minutes cold, seconds incremental |
| Peak memory | bounded, documented budget; sublinear-ish via streaming |
| `rie context` latency | seconds on a warm graph (bounded query) |

Budgets are enforced as CI regression gates on the `large` fixture.

## Techniques (how we hit the targets)

| Technique | Where | Effect |
|---|---|---|
| **Native Tree-sitter + `better-sqlite3`** | parsing, storage | fastest hot paths (`ADR-005/006/007`) |
| **Worker-thread parallelism** | per-file stages | uses all cores; deterministic merge |
| **Content-addressed incremental cache** | across runs | re-runs do work ∝ change (`Caching.md`) |
| **Streaming + AST release** | pipeline | flat memory; no whole-repo residency |
| **Bounded queries** | plugins/queries | mandatory depth/budget limits (`05-KnowledgeGraph/QueryModel.md`) |
| **Indexed storage** | GraphStore | `(type,src)`/`(type,dst)`/FTS indexes (`GraphSchema.md`) |
| **Batched transactions** | graph build | bulk insert in one tx |
| **Linking on FileFacts, not source** | stage ⑦ | cheap global join |

## Memory strategy

- Files and syntax trees flow through the pipeline **per file** and are released after producing FileFacts — RIE never holds all ASTs at once.
- The global symbol/export index (linking) is the main resident structure; it holds exports where possible, not every symbol.
- SQLite uses memory-mapped reads + a tuned page cache; the graph lives on disk, not in RAM.
- Backpressure (bounded work queue) keeps peak memory flat under high parallelism.

## Measurement (no guessing)

- **Benchmark harness** (`@priyanshu-dev0104/rie-testkit` + CI): cold throughput, incremental speedup, peak RSS, query latency — on `small`/`medium`/`large` fixtures.
- **Per-stage timings** in every RunReport (`13-Operations/Observability.md`) → find the actual hot stage before optimizing.
- **Regression gate:** CI fails if a metric regresses beyond a threshold vs the tracked baseline.
- Optimization is **evidence-driven**: profile, fix the measured bottleneck, re-measure. No speculative optimization that risks determinism/clarity.

## Known bottlenecks & mitigations

```mermaid
flowchart TB
    A[Parsing large repos] -->|mitigate| A1[native + parallel + cache]
    B[Cross-file linking join] -->|mitigate| B1[compact FileFacts + affected-set incremental]
    C[CALLS/REFERENCES volume] -->|mitigate| C1[indexed edges + bounded traversal]
    D[Deep/broad graph queries] -->|mitigate| D1[mandatory depth/budget + ranking]
    E[Memory on huge repos] -->|mitigate| E1[streaming + AST release + on-disk graph]
    F[Native addon perf ceiling] -->|escalate| F1[Rust hot-path module behind interfaces (ADR-005)]
```

- The **linking join** is the single global step; if it becomes the bottleneck at scale, sub-steps parallelize and it stays incremental (affected-set only).
- If the TS/Node ceiling is hit despite all of the above, the pre-planned escape hatch is a **Rust→WASM/native hot-path module** behind the existing `Parser`/stage interfaces — a localized change, not a rewrite (`ADR-005`).

## Query performance

- All plugin/graph queries are **bounded** (depth + node/edge budgets) — a hard guard against pathological traversals on 10⁸-edge graphs (`QueryModel.md`).
- Hot access patterns (callers/callees/importers/search) map to specific indexes.
- The AI-context plugin fills a token budget with a *ranked, pruned* subgraph rather than a huge traversal — fast and relevant.

## Scaling posture by version

- **V1–V3:** single-machine performance via the techniques above.
- **V4:** WASM parser/store in-editor; watch-mode incrementality keeps interactions sub-second.
- **V5:** horizontal scale (job fleet, server graph store) for team-scale repos and concurrency — `15-Platform-Evolution/ScalabilityAndBottlenecks.md`.

## Reviewer checklist

1. Hot paths use native addons + parallelism; queries are bounded.
2. Memory is flat via streaming/AST release; graph is on disk.
3. Benchmarks + per-stage timings exist; CI gates regressions.
4. Optimization is measured, and never breaks determinism.
5. The Rust-hot-path escalation path is preserved by the interfaces.
