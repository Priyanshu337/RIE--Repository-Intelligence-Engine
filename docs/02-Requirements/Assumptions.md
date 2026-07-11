# Assumptions

Things we believe true but haven't fully verified, which the design depends on. Making them explicit lets us test them and know what to revisit if one proves false. Fixed givens are `Constraints.md`; risks/validation also appear in `01-Research/MarketResearch.md`.

## Product assumptions

| ID | Assumption | If false… | Validation |
|---|---|---|---|
| A-prod-1 | Structure-aware context meaningfully beats flat dumps for AI tasks. | core thesis weakens; pivot emphasis | win-rate + agent-task eval (`00-Overview/SuccessMetrics.md`) |
| A-prod-2 | Developers will run a lightweight scan (vs zero-effort dump) for better results. | adoption friction | ≤60s first insight; auto-scan on `rie context` |
| A-prod-3 | "Used every week" is achievable via context + onboarding + (later) docs/diagrams. | retention low | weekly-active + repeat-use telemetry |
| A-prod-4 | A third-party plugin ecosystem will form. | platform thesis weak; still useful as a tool | 3+ external plugins in 6 months |

## Technical assumptions

| ID | Assumption | If false… | Validation |
|---|---|---|---|
| A-tech-1 | Tree-sitter grammars exist and are good enough for the target languages. | limited language depth | per-language accuracy on fixtures |
| A-tech-2 | Deterministic static analysis yields "good enough" structural semantics without full type inference. | quality gap on hard cases | edge-accuracy ≥95%; honest `resolved`/`confidence` |
| A-tech-3 | SQLite (native + WASM) meets performance & portability needs at target scale. | revisit storage (pluggable) | benchmarks vs budgets (`13-Operations/Performance.md`) |
| A-tech-4 | TS/Node + native addons + parallelism + incrementality hits large-repo budgets. | escalate hot paths to Rust/WASM (`ADR-005`) | perf regression gate on `large` fixture |
| A-tech-5 | Incremental (delta) updates can stay equal to cold rebuilds as semantics deepen. | coarser invalidation | "incremental == cold" property test |
| A-tech-6 | Content hashing reliably detects change (no meaningful collisions). | correctness risk | strong hash (BLAKE3/xxhash); standard assumption |

## Environmental assumptions

| ID | Assumption | If false… |
|---|---|---|
| A-env-1 | Users have Node 20+ (or use `npx`). | provide clear install guidance / container image |
| A-env-2 | Repos are primarily text source in known languages. | unknown files handled fail-soft; still produce a partial graph |
| A-env-3 | Repos fit on a single machine's disk for V1. | very-large orgs are a V5 hosted concern |
| A-env-4 | Users accept a local `.rie/` working dir (gitignorable). | configurable location; safe to delete |

## Scope assumptions

| ID | Assumption | If false… |
|---|---|---|
| A-scope-1 | Local-first is the right V1 (hosted can wait for V5). | if strong early team demand, re-sequence toward V5 |
| A-scope-2 | Starting with a focused language set (TS/JS first) is acceptable. | prioritize additional `@rie/lang-*` sooner |
| A-scope-3 | The compiler-pipeline + graph model generalizes across languages. | language-specific escape hatches in adapters |

## Assumptions vs decisions

Where an assumption is load-bearing for a decision, the decision's ADR names it and its revisit trigger (e.g. `ADR-005` revisits if A-tech-4 fails; `ADR-007` revisits if A-tech-3 fails). This keeps "what we bet on" traceable to "what we'd change if the bet is wrong."

## Review cadence

Assumptions are reviewed at milestone gates (`09-Implementation/Milestones.md`) and when telemetry/benchmarks provide evidence. A falsified assumption triggers the relevant ADR's revisit process, not an ad-hoc scramble.
